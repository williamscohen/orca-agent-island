//! Headless stub for targets without a native window backend (Linux CI).
//! It implements the NDJSON lifecycle so `cargo test` and a basic smoke run
//! work on Ubuntu without pulling GTK/WebKit. No binary is distributed for
//! Linux.

use std::io::{self, Write};

use crate::engine::Engine;
use crate::platform::platform_name;
use crate::protocol::{decode_worker_line, read_bounded_lines, HelperMessage, MAX_LINE_BYTES};

fn now_ms() -> f64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

fn emit(message: &HelperMessage) {
    let mut out = io::stdout().lock();
    let _ = out.write_all(message.to_line().as_bytes());
    let _ = out.flush();
}

pub fn run() -> ! {
    emit(&HelperMessage::ready(platform_name()));
    let mut engine = Engine::new();
    let stdin = io::stdin();
    let _ = read_bounded_lines(
        stdin.lock(),
        MAX_LINE_BYTES,
        |line| match decode_worker_line(line) {
            Ok(message) => {
                let now = now_ms();
                let fx = engine.apply_worker(message, now);
                for msg in &fx.emit {
                    emit(msg);
                }
                if fx.exit {
                    let _ = io::stdout().flush();
                    std::process::exit(0);
                }
            }
            Err(err) => {
                if err != crate::protocol::DecodeError::Empty {
                    eprintln!(
                        "[agent-island-helper] dropped worker line: {}",
                        err.reason()
                    );
                }
            }
        },
    );
    // stdin EOF or read error: self-exit immediately.
    let _ = io::stdout().flush();
    std::process::exit(0);
}
