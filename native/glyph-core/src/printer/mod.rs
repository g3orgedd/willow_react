//! CLARiTY ZBC2 protocol and conservative CIFF file exchange.
//! Wire behavior is ported from the independently verified JavaScript implementation.
pub mod client;
pub mod config;
pub mod files;
pub mod monitor;
pub mod protocol;
pub mod rpc;
pub mod xml;
pub type Result<T> = std::result::Result<T, String>;
pub use rpc::dispatch;
