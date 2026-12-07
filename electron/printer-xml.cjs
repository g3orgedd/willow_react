// Restricted XML reader for the CLARiTY Params dialect. No DTDs or external entities.
const MAX_XML_BYTES = 8 * 1024 * 1024;
const PARAMETER_TYPES = new Set(['Num', 'Str', 'Sta']);

function decodeEntities(text) {
  return text.replace(/&([^;]*);/g, (_, entity) => {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (Object.hasOwn(named, entity)) return named[entity];
    if (!/^#(?:[0-9]+|x[0-9a-f]+)$/i.test(entity)) throw new Error('Unsupported XML entity.');
    const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (!(code === 9 || code === 10 || code === 13 || code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff))) {
      throw new Error('Invalid XML character.');
    }
    return String.fromCodePoint(code);
  });
}

function escapeXml(value) {
  const text = String(value);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(text)) throw new Error('Invalid XML character.');
  return text.replace(/[&<>"'\r\n\t]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\r': '&#13;', '\n': '&#10;', '\t': '&#9;' })[char]);
}

function parseXml(xml, rootTag, contentRanges) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > MAX_XML_BYTES) throw new Error('Invalid configuration size.');
  const normalizeNewlines = value => value.replace(/\r\n?/g, '\n');
  const document = { tag: '#document', attrs: {}, children: [], text: '' };
  const stack = [document];
  let cursor = xml.startsWith('\uFEFF') ? 1 : 0;
  let nodes = 0;
  const token = /<!--[\s\S]*?-->|<\?xml\s[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/[A-Za-z_][\w:.-]*\s*>|<[A-Za-z_][\w:.-]*(?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>|[^<]+/gy;
  while (cursor < xml.length) {
    token.lastIndex = cursor;
    const match = token.exec(xml);
    if (!match) throw new Error('Malformed configuration XML.');
    cursor = token.lastIndex;
    const raw = match[0];
    const parent = stack[stack.length - 1];
    if (raw.startsWith('<!--')) continue;
    if (raw.startsWith('<?')) {
      if (stack.length !== 1 || document.children.length) throw new Error('Unexpected XML declaration.');
      continue;
    }
    if (raw.startsWith('<![CDATA[')) { parent.text += normalizeNewlines(raw.slice(9, -3)); continue; }
    if (raw.startsWith('</')) {
      if (stack.length === 1 || parent.tag !== raw.slice(2, -1).trim()) throw new Error('Mismatched XML element.');
      if (contentRanges) contentRanges.get(parent).end = match.index;
      stack.pop();
    } else if (raw.startsWith('<')) {
      if (++nodes > 50000 || stack.length > 128) throw new Error('Configuration XML exceeds limits.');
      const tag = /^<([\w:.-]+)/.exec(raw)[1];
      const attrs = Object.create(null);
      const attributes = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      for (const attr of raw.matchAll(attributes)) {
        if (Object.hasOwn(attrs, attr[1])) throw new Error('Duplicate XML attribute.');
        attrs[attr[1]] = decodeEntities(normalizeNewlines(attr[2] ?? attr[3]).replace(/[\t\n]/g, ' '));
      }
      const node = { tag, attrs, children: [], text: '' };
      parent.children.push(node);
      if (!raw.endsWith('/>')) {
        stack.push(node);
        contentRanges?.set(node, { start: cursor, end: cursor });
      }
    } else {
      if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(raw)) throw new Error('Malformed XML entity.');
      parent.text += decodeEntities(normalizeNewlines(raw));
    }
  }
  if (stack.length !== 1 || document.children.length !== 1 || document.text.trim() || document.children[0].tag !== rootTag) {
    throw new Error(`The printer did not return a ${rootTag} document.`);
  }
  return document.children[0];
}

function parseParameters(xml) {
  const root = parseXml(xml, 'Params');
  const parameters = new Map();
  function visit(node, path) {
    const id = node.attrs.id;
    if (node.tag === 'Params') return node.children.forEach(child => visit(child, []));
    if (typeof id !== 'string') return;
    const nextPath = node.tag === 'Col' && id === '' && !path.length ? path : [...path, id];
    if (node.tag === 'Col') return node.children.forEach(child => visit(child, nextPath));
    const key = JSON.stringify(nextPath);
    if (parameters.has(key)) throw new Error('Duplicate parameter path in configuration.');
    parameters.set(key, { ...node, path: nextPath });
  }
  visit(root, []);
  return { root, parameters };
}

function validateChanges(changes, configuration) {
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > 100) throw new Error('Choose between 1 and 100 parameter changes.');
  const seen = new Set();
  return changes.map(change => {
    if (!change || !Array.isArray(change.path) || change.path.length < 1 || change.path.length > 64 ||
        change.path.some(part => typeof part !== 'string' || !part || part.length > 1024) ||
        typeof change.value !== 'string' || typeof change.previousValue !== 'string' || change.value.length > 65536) {
      throw new Error('Invalid parameter change.');
    }
    const key = JSON.stringify(change.path);
    if (seen.has(key)) throw new Error('Duplicate parameter change.');
    seen.add(key);
    const parameter = configuration.parameters.get(key);
    if (!parameter || !PARAMETER_TYPES.has(parameter.tag) || parameter.tag !== change.type) throw new Error('Unsupported or missing parameter.');
    const flags = parameter.attrs.flags;
    if (!/^\d+$/.test(flags ?? '') || Number(flags) > 0xffffffff || (Number(flags) & 0x120) !== 0) {
      throw new Error(`Parameter ${change.path.join('/')} is read-only or unavailable.`);
    }
    if ((Number(flags) & 2) === 0) throw new Error('The parameter does not permit XML value updates.');
    if (parameter.children.length) throw new Error('Compound parameters cannot be edited.');
    if (parameter.text !== change.previousValue) throw new Error(`Parameter changed on printer: ${change.path.join('/')}. Reload its configuration.`);
    escapeXml(change.value);
    if (parameter.tag === 'Num' || parameter.tag === 'Sta') {
      if (!/^[+-]?\d+$/.test(change.value) || !Number.isSafeInteger(Number(change.value)) ||
          Number(change.value) < -2147483648 || Number(change.value) > 2147483647) throw new Error('Invalid integer parameter value.');
      const value = Number(change.value);
      for (const bound of ['min', 'max']) {
        const limit = parameter.attrs[bound];
        if (limit !== undefined && Number.isFinite(Number(limit)) && (bound === 'min' ? value < Number(limit) : value > Number(limit))) {
          throw new Error(`Parameter ${change.path.join('/')} is outside its ${bound} limit.`);
        }
      }
      const interval = Number(parameter.attrs.interval);
      if (Number.isInteger(interval) && interval > 0 && (value - Number(parameter.attrs.min || 0)) % interval !== 0) {
        throw new Error('Parameter value does not match its interval.');
      }
    } else {
      for (const bound of ['min', 'max']) {
        const limit = parameter.attrs[bound];
        if (limit !== undefined && /^\d+$/.test(limit) && (bound === 'min' ? change.value.length < Number(limit) : change.value.length > Number(limit))) {
          throw new Error(`Parameter ${change.path.join('/')} is outside its ${bound} length.`);
        }
      }
    }
    return { ...change, value: parameter.tag === 'Str' ? change.value : String(Number(change.value)), path: [...change.path] };
  });
}

function buildUpdateXml(changes, configuration) {
  if (!configuration?.root) throw new Error('A current printer configuration is required for writing.');
  const selected = new Map(changes.map(change => [JSON.stringify(change.path), change]));
  const attributes = node => Object.entries(node.attrs).map(([name, value]) => ` ${name}="${escapeXml(value)}"`).join('');
  function render(node, path) {
    if (node.tag === 'Params') return `<Params${attributes(node)}>${node.children.map(child => render(child, [])).join('')}</Params>`;
    const id = node.attrs.id;
    if (typeof id !== 'string') return '';
    const next = node.tag === 'Col' && id === '' && !path.length ? path : [...path, id];
    if (node.tag === 'Col') {
      const children = node.children.map(child => render(child, next)).join('');
      return children ? `<Col${attributes(node)}>${children}</Col>` : '';
    }
    const change = selected.get(JSON.stringify(next));
    // Native ProcessXML silently ignores values without the parameter/collection
    // flags. Preserve the device's metadata and send only the selected leaves.
    return change ? `<${node.tag}${attributes(node)}>${escapeXml(change.value)}</${node.tag}>` : '';
  }
  return `<?xml version="1.0" ?>${render(configuration.root, [])}`;
}

module.exports = { MAX_XML_BYTES, parseXml, parseParameters, escapeXml, validateChanges, buildUpdateXml };
