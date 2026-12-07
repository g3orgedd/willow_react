//! Synchronous native TCP service. Requests are serialized by the owning RPC host;
//! each service operation uses a new connection. Writes are never retried.
use super::{
    files,
    protocol::*,
    xml::{self, Change, Configuration, Node},
    Result,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashSet, VecDeque},
    io::{Read, Write},
    net::{IpAddr, SocketAddr, TcpStream},
    time::{Duration, Instant},
};
pub const READ_CONFIGURATION_XML: &str =
    "<?xml version=\"1.0\" ?><Params><Col id=\"\" getFlags=\"32\" getDepth=\"-1\"/></Params>";

pub fn normalize_endpoint(host: &str, port: u16) -> Result<SocketAddr> {
    let ip = host
        .parse::<IpAddr>()
        .map_err(|_| "Enter a valid printer IP address and port (1–65535).")?;
    if port == 0 {
        return Err("Enter a valid printer IP address and port (1–65535).".into());
    }
    Ok(SocketAddr::new(ip, port))
}
pub struct PrinterClient {
    socket: TcpStream,
    decoder: FrameDecoder,
    assembler: MessageAssembler,
    received: HashSet<(u16, u16, bool)>,
    frames: VecDeque<Frame>,
    pub protocol_version: u16,
    pub information: Option<Information>,
    sequence: u16,
    timeout: Duration,
}
impl PrinterClient {
    pub fn connect(endpoint: SocketAddr, timeout: Duration) -> Result<Self> {
        let socket = TcpStream::connect_timeout(&endpoint, timeout)
            .map_err(|e| format!("Printer connection failed ({e})."))?;
        socket.set_nodelay(true).map_err(|e| e.to_string())?;
        socket
            .set_write_timeout(Some(timeout))
            .map_err(|e| e.to_string())?;
        let mut client = Self {
            socket,
            decoder: FrameDecoder::default(),
            assembler: MessageAssembler::new(xml::MAX_XML_BYTES + 1024, 8),
            received: HashSet::new(),
            frames: VecDeque::new(),
            protocol_version: 2,
            information: None,
            sequence: 0,
            timeout,
        };
        let response = client.exchange(
            &encode_information_request(&[1, 7])?,
            &[INFORMATION_RESPONSE],
        )?;
        let info = decode_information_response(&response)?;
        client.protocol_version = if info.protocol_version == 0 {
            2
        } else {
            info.protocol_version
        };
        client.information = Some(info);
        Ok(client)
    }
    fn next_frame(&mut self, deadline: Instant, label: &str) -> Result<Frame> {
        loop {
            if let Some(frame) = self.frames.pop_front() {
                return Ok(frame);
            }
            let remaining=deadline.checked_duration_since(Instant::now()).ok_or_else(||format!("Printer {label} timed out. Check the CLARiTY configuration port and other open connections."))?;
            self.socket
                .set_read_timeout(Some(remaining))
                .map_err(|e| e.to_string())?;
            let mut data = [0u8; 65536];
            let count=self.socket.read(&mut data).map_err(|e|if matches!(e.kind(),std::io::ErrorKind::TimedOut|std::io::ErrorKind::WouldBlock){format!("Printer {label} timed out. Check the CLARiTY configuration port and other open connections.")}else{format!("The printer connection was interrupted: {e}")})?;
            if count == 0 {
                return Err(
                    "The printer closed the connection before completing the request.".into(),
                );
            }
            self.frames.extend(self.decoder.push(&data[..count])?);
        }
    }
    fn receive(
        &mut self,
        frame: &Frame,
        sequence: u16,
        response_types: &[u16],
        response: &mut Option<Vec<u8>>,
    ) -> Result<()> {
        if frame.flags & NAK != 0 {
            return Err("The printer rejected a protocol packet.".into());
        }
        if frame.flags & ACK != 0 {
            return Ok(());
        }
        self.socket
            .write_all(&encode_ack(frame, self.protocol_version, false)?)
            .map_err(|e| format!("Printer acknowledgement failed: {e}"))?;
        if !self
            .received
            .insert((frame.sequence, frame.packet, frame.flags & ASYNC != 0))
        {
            return Ok(());
        }
        if self.received.len() > 100000 {
            return Err("Too many printer response packets.".into());
        }
        if let Some(message) = self.assembler.push(frame)? {
            if message.flags & ASYNC == 0
                && message.sequence == sequence
                && response_types.contains(&decode_message(&message.payload)?.0)
            {
                *response = Some(message.payload);
            }
        }
        Ok(())
    }
    pub fn exchange(&mut self, message: &[u8], response_types: &[u16]) -> Result<Vec<u8>> {
        let sequence = self.sequence;
        self.sequence = self.sequence.wrapping_add(1);
        let deadline = Instant::now() + self.timeout;
        let mut response = None;
        for (packet, payload) in message.chunks(512).enumerate() {
            let flags = CRC
                | if packet == 0 { FIRST } else { 0 }
                | if (packet + 1) * 512 >= message.len() {
                    LAST
                } else {
                    0
                };
            self.socket
                .write_all(&encode_frame(
                    payload,
                    sequence,
                    packet as u16,
                    flags,
                    None,
                )?)
                .map_err(|e| format!("Printer connection failed ({e})."))?;
            loop {
                let frame = self.next_frame(deadline, "acknowledgement")?;
                self.receive(&frame, sequence, response_types, &mut response)?;
                if frame.flags & ACK != 0
                    && frame.sequence == sequence
                    && frame.packet == packet as u16
                {
                    break;
                }
            }
        }
        loop {
            if let Some(value) = response {
                return Ok(value);
            }
            let frame = self.next_frame(deadline, "response")?;
            self.receive(&frame, sequence, response_types, &mut response)?;
        }
    }
    pub fn xml(
        &mut self,
        text: &str,
        allow_empty: bool,
    ) -> Result<(String, Option<Configuration>)> {
        let response = self.exchange(
            &encode_xml_message(text, self.protocol_version >= 3, false)?,
            &[0x5013, 0x5113],
        )?;
        let text = decode_xml_message(&response, "windows-1251")?;
        if allow_empty && text.trim().is_empty() {
            return Ok((text, None));
        }
        let parsed = xml::parse_parameters(&text)?;
        fn check(node: &Node) -> Result<()> {
            if node.tag.eq_ignore_ascii_case("Err") || node.tag.eq_ignore_ascii_case("Error") {
                return Err(format!(
                    "Printer rejected the parameter request: {}",
                    node.text.chars().take(200).collect::<String>()
                ));
            }
            for (name, value) in &node.attrs {
                if ["err", "error", "errorcode"].contains(&name.to_ascii_lowercase().as_str())
                    && !value.is_empty()
                    && value != "0"
                {
                    return Err(format!(
                        "Printer rejected the parameter request ({}).",
                        value.chars().take(120).collect::<String>()
                    ));
                }
            }
            for child in &node.children {
                check(child)?;
            }
            Ok(())
        }
        check(&parsed.root)?;
        Ok((text, Some(parsed)))
    }
    pub fn read_file(&mut self, file_type: u16, name: &str) -> Result<files::FileTransfer> {
        let reply = self.exchange(
            &files::encode_file_request(file_type, name, 0, None, self.protocol_version)?,
            &files::FILE_REPLIES,
        )?;
        files::decode_file_transfer(
            &reply,
            Some(file_type),
            if file_type == 1 { Some(name) } else { None },
        )
    }
    pub fn list_jobs(&mut self) -> Result<Vec<files::Job>> {
        files::parse_job_listing(&self.read_file(7, "")?.data)
    }
}
impl Drop for PrinterClient {
    fn drop(&mut self) {
        let _ = self.socket.shutdown(std::net::Shutdown::Both);
    }
}

pub fn check_web_monitor(host: &str) -> Result<Value> {
    let endpoint = normalize_endpoint(host, 80)?;
    let timeout = Duration::from_secs(5);
    let mut socket = TcpStream::connect_timeout(&endpoint, timeout).map_err(|e| e.to_string())?;
    socket
        .set_read_timeout(Some(timeout))
        .map_err(|e| e.to_string())?;
    socket
        .set_write_timeout(Some(timeout))
        .map_err(|e| e.to_string())?;
    let authority = if endpoint.is_ipv6() {
        format!("[{host}]")
    } else {
        host.to_string()
    };
    socket.write_all(format!("GET / HTTP/1.1\r\nHost: {authority}\r\nConnection: close\r\nCache-Control: no-cache\r\n\r\n").as_bytes()).map_err(|e|e.to_string())?;
    let deadline = Instant::now() + timeout;
    let mut header = Vec::new();
    let mut buffer = [0u8; 1024];
    loop {
        if header.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
        if header.len() > 65536 || Instant::now() >= deadline {
            return Err("Invalid or timed out printer HTTP response.".into());
        }
        socket
            .set_read_timeout(Some(
                deadline
                    .saturating_duration_since(Instant::now())
                    .max(Duration::from_millis(1)),
            ))
            .map_err(|e| e.to_string())?;
        let n = socket.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("Incomplete printer HTTP response.".into());
        }
        header.extend(&buffer[..n]);
    }
    let text = String::from_utf8_lossy(&header);
    let mut lines = text.split("\r\n");
    let status = lines
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or("Invalid printer HTTP response.")?;
    if !(200..300).contains(&status) {
        return Err(format!("HTTP {status}"));
    }
    for line in lines.take_while(|l| !l.is_empty()) {
        if let Some((key, value)) = line.split_once(':') {
            if key.eq_ignore_ascii_case("x-frame-options")
                && ["DENY", "SAMEORIGIN"]
                    .iter()
                    .any(|v| value.trim().eq_ignore_ascii_case(v))
            {
                return Err(
                    "The printer does not allow embedding. Open its web interface in a browser."
                        .into(),
                );
            }
        }
    }
    Ok(json!({"url":format!("http://{authority}/")}))
}

pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    let host = args["host"]
        .as_str()
        .ok_or("Enter a valid printer IP address and port (1–65535).")?;
    if method == "checkWebMonitor" {
        return check_web_monitor(host);
    }
    let port = args["port"]
        .as_u64()
        .or_else(|| args["port"].as_str().and_then(|s| s.parse().ok()))
        .filter(|p| *p > 0 && *p <= 65535)
        .ok_or("Enter a valid printer IP address and port (1–65535).")? as u16;
    let endpoint = normalize_endpoint(host, port)?;
    let name = if ["downloadJob", "deleteJob", "uploadJob"].contains(&method) {
        Some(files::job_name(args["name"].as_str().ok_or("Invalid printer filename.")?)?.to_owned())
    } else {
        None
    };
    let data = if method == "uploadJob" {
        let bytes = super::rpc::bytes(&args["data"])?;
        files::validate_ciff(&bytes)?;
        Some(bytes)
    } else {
        None
    };
    if method == "deleteJob" && args["confirmed"] != true {
        return Err("Confirm deletion of this printer template.".into());
    }
    let timeout =
        Duration::from_millis(args["timeoutMs"].as_u64().unwrap_or(15000).clamp(1, 120000));
    let mut client = PrinterClient::connect(endpoint, timeout)?;
    match method {
        "listJobs" => Ok(json!({"jobs":client.list_jobs()?})),
        "downloadJob" => {
            let result = client.read_file(1, name.as_deref().unwrap())?;
            let text = files::validate_ciff(&result.data)?;
            Ok(json!({"name":result.name,"data":result.data,"text":text}))
        }
        "readConfiguration" => Ok(json!({"xml":client.xml(READ_CONFIGURATION_XML,false)?.0})),
        "applyChanges" => {
            let (_, before) = client.xml(READ_CONFIGURATION_XML, false)?;
            let before = before.unwrap();
            let changes: Vec<Change> = serde_json::from_value(args["changes"].clone())
                .map_err(|_| "Invalid parameter change.")?;
            let changes = xml::validate_changes(&changes, &before)?;
            client.xml(&xml::build_update_xml(&changes, &before)?, true)?;
            let (text,after)=client.xml(READ_CONFIGURATION_XML,false).map_err(|e|format!("Changes were sent, but readback failed. Reload the printer configuration before continuing. {e}"))?;
            let after = after.unwrap();
            let mismatch = changes
                .iter()
                .filter(|c| {
                    after
                        .parameters
                        .get(&xml::path_key(&c.path))
                        .is_none_or(|p| p.node.text != c.value)
                })
                .count();
            if mismatch > 0 {
                return Err(format!("Readback did not confirm {mismatch} parameter change(s). Reload the printer configuration before continuing."));
            }
            Ok(json!({"xml":text,"applied":changes.len()}))
        }
        "deleteJob" => {
            let name = name.unwrap();
            let existing = client
                .list_jobs()?
                .into_iter()
                .find(|j| j.name.to_lowercase() == name.to_lowercase())
                .ok_or("The template is no longer on the printer. Refresh the directory.")?;
            let response=client.exchange(&files::encode_delete_job(&existing.name,client.protocol_version)?,&[0,0x5005,0x500d]).map_err(|e|format!("Deletion was interrupted; the file may already be deleted. Refresh the printer directory before retrying. {e}"))?;
            let (kind, body) = decode_message(&response)?;
            if kind != 0 {
                return Err(format!(
                    "The printer rejected template deletion{}.",
                    if body.len() >= 2 {
                        format!(" (code {})", u16::from_le_bytes([body[0], body[1]]))
                    } else {
                        String::new()
                    }
                ));
            }
            if !body.is_empty() {
                return Err(
                    "Unexpected printer deletion acknowledgement. Refresh the directory.".into(),
                );
            }
            let jobs=client.list_jobs().map_err(|e|format!("Deletion was sent, but could not be verified. Refresh the printer directory before retrying. {e}"))?;
            if jobs
                .iter()
                .any(|j| j.name.to_lowercase() == existing.name.to_lowercase())
            {
                return Err(
                    "The template is still on the printer. Deletion was not confirmed.".into(),
                );
            }
            Ok(json!({"name":existing.name,"deleted":true,"jobs":jobs}))
        }
        "uploadJob" => {
            let name = name.unwrap();
            let data = data.unwrap();
            let existing = client
                .list_jobs()?
                .into_iter()
                .find(|j| j.name.to_lowercase() == name.to_lowercase());
            if let Some(existing) = existing {
                let before = client.read_file(1, &existing.name)?;
                let fingerprint = format!("{:x}", Sha256::digest(&before.data));
                if args["expectedSha256"].as_str() != Some(&fingerprint) {
                    return Ok(json!({"conflict":true,"name":existing.name,"sha256":fingerprint}));
                }
            } else if args["expectedSha256"]
                .as_str()
                .is_some_and(|s| !s.is_empty())
            {
                return Err(
                    "The printer file changed. Refresh the directory before replacing it.".into(),
                );
            }
            let response=client.exchange(&files::encode_file_transfer(&name,&data,client.protocol_version,1)?,&[0,0x500d,0x5005]).map_err(|e|format!("The transfer was interrupted; the file may already be stored. Refresh the printer directory before retrying. {e}"))?;
            let (kind, body) = decode_message(&response)?;
            if kind == 0x5005 {
                files::decode_file_transfer(&response, None, None)?;
            }
            if kind == 0x500d {
                if body.len() != 2 {
                    return Err(
                        "Invalid printer transfer error response. Refresh the printer directory."
                            .into(),
                    );
                }
                return Err(format!(
                    "The printer rejected template storage (code {}).",
                    u16::from_le_bytes([body[0], body[1]])
                ));
            }
            if !body.is_empty() {
                return Err("Unexpected printer transfer acknowledgement.".into());
            }
            let stored=client.read_file(1,&name).map_err(|e|format!("The file was sent, but readback failed. Refresh the printer directory before retrying. {e}"))?;
            let verification = files::compare_ciff_readback(&data, &stored.data)?;
            if !verification.matches {
                return Err("The printer returned different template content. Refresh the printer directory before retrying.".into());
            }
            Ok(
                json!({"name":name,"size":stored.data.len(),"verified":true,"normalized":verification.normalized}),
            )
        }
        _ => Err(format!("Unknown printer service method: {method}")),
    }
}
