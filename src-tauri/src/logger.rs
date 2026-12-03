use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use chrono::Local;

static LOG_MUTEX: Mutex<()> = Mutex::new(());

pub fn log_path() -> PathBuf {
    if let Ok(p) = std::env::var("JEFECITO_DB") {
        let pb = PathBuf::from(p);
        return pb.parent().unwrap_or(&pb).join("jefecito.log");
    }
    dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")).join(".jefecito").join("jefecito.log")
}

pub fn log(level: &str, target: &str, message: &str) {
    let now = Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
    let line = format!("[{now}] [{level}] [{target}] {message}\n");

    eprint!("{line}");

    let path = log_path();
    if let Ok(_lock) = LOG_MUTEX.lock() {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
            let _ = f.write_all(line.as_bytes());
        }
    }
}

pub fn info(target: &str, message: &str) {
    log("INFO", target, message);
}

#[allow(dead_code)]
pub fn warn(target: &str, message: &str) {
    log("WARN", target, message);
}

#[allow(dead_code)]
pub fn error(target: &str, message: &str) {
    log("ERROR", target, message);
}

pub fn init() {
    let path = log_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    // Rotate log if it exceeds 5 MB
    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > 5 * 1024 * 1024 {
            let backup = path.with_extension("log.old");
            let _ = fs::rename(&path, backup);
        }
    }

    info("lifecycle", &format!("=== Jefecito starting (PID: {}, OS: {}) ===", std::process::id(), std::env::consts::OS));

    // Install global panic hook to capture crash stacktraces
    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let now = Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
        let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "Box<dyn Any>".to_string()
        };

        let location = info.location().map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column())).unwrap_or_else(|| "unknown".into());
        let crash_msg = format!(
            "\n=======================================================\n\
             FATAL CRASH / PANIC at {}\n\
             Location: {}\n\
             Payload: {}\n\
             =======================================================\n",
            now, location, payload
        );

        eprintln!("{crash_msg}");

        let log_file = log_path();
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_file) {
            let _ = f.write_all(crash_msg.as_bytes());
        }

        let crash_file = log_file.parent().unwrap_or(&log_file).join("crash.log");
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&crash_file) {
            let _ = f.write_all(crash_msg.as_bytes());
        }

        prev_hook(info);
    }));
}
