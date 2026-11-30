use std::{
    ffi::{OsStr, OsString},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use sha2::{Digest, Sha256};
use windows_sys::Win32::{
    Foundation::{CloseHandle, WAIT_OBJECT_0},
    System::{
        SystemInformation::GetSystemDirectoryW,
        Threading::{GetExitCodeProcess, WaitForSingleObject, CREATE_NO_WINDOW},
    },
    UI::{
        Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW},
        WindowsAndMessaging::SW_HIDE,
    },
};

use super::{discovery, game::Result};

pub const FLAG: &str = "--allow-duels-private-firewall";

fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain(std::iter::once(0)).collect()
}

pub fn request(port: u16) -> Result<()> {
    let exe = std::env::current_exe().map_err(|_| "Percorso di ManaTeca non disponibile.")?;
    let exe = wide(exe.as_os_str());
    let verb = wide(OsStr::new("runas"));
    let arguments = wide(OsStr::new(&format!("{FLAG} {port}")));
    let mut launch: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    launch.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    launch.fMask = SEE_MASK_NOCLOSEPROCESS;
    launch.lpVerb = verb.as_ptr();
    launch.lpFile = exe.as_ptr();
    launch.lpParameters = arguments.as_ptr();
    launch.nShow = SW_HIDE;
    if unsafe { ShellExecuteExW(&mut launch) } == 0 || launch.hProcess.is_null() {
        return Err("Autorizzazione Windows annullata o non disponibile.".into());
    }
    let mut status = 1;
    let completed = unsafe { WaitForSingleObject(launch.hProcess, u32::MAX) } == WAIT_OBJECT_0
        && unsafe { GetExitCodeProcess(launch.hProcess, &mut status) } != 0;
    unsafe {
        CloseHandle(launch.hProcess);
    }
    if completed && status == 0 {
        Ok(())
    } else {
        Err("Windows non ha applicato tutte le autorizzazioni per Duelli.".into())
    }
}

fn system_netsh() -> Option<PathBuf> {
    let mut path = [0u16; 32768];
    let length = unsafe { GetSystemDirectoryW(path.as_mut_ptr(), path.len() as u32) } as usize;
    if length == 0 || length >= path.len() {
        return None;
    }
    Some(PathBuf::from(OsString::from_wide(&path[..length])).join("netsh.exe"))
}

fn settings(exe: &Path, protocol: &str, port: u16) -> (String, Vec<OsString>) {
    let path = exe
        .as_os_str()
        .encode_wide()
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>();
    let digest = Sha256::digest(path);
    let name = format!(
        "ManaTeca Duelli {protocol} {port} {:02x}{:02x}{:02x}{:02x}",
        digest[0], digest[1], digest[2], digest[3]
    );
    let mut program = OsString::from("program=");
    program.push(exe);
    let values = vec![
        "dir=in".into(),
        "action=allow".into(),
        "enable=yes".into(),
        "profile=private".into(),
        "remoteip=LocalSubnet".into(),
        format!("protocol={protocol}").into(),
        format!("localport={port}").into(),
        program,
    ];
    (name, values)
}

pub fn apply(port: u16) -> bool {
    if port == 0 {
        return false;
    }
    let (Some(netsh), Ok(exe)) = (system_netsh(), std::env::current_exe()) else {
        return false;
    };
    let rule = |protocol: &str, port| {
        let (name, values) = settings(&exe, protocol, port);
        let name = format!("name={name}");
        let execute = |verb, new| {
            let mut command = Command::new(&netsh);
            command.args(["advfirewall", "firewall", verb, "rule", &name]);
            if new {
                command.arg("new");
            }
            command
                .args(&values)
                .creation_flags(CREATE_NO_WINDOW)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|status| status.success())
        };
        execute("set", true) || execute("add", false)
    };
    let game = rule("TCP", port);
    let discovery = rule("UDP", discovery::PORT);
    game && discovery
}

#[cfg(test)]
#[test]
fn rule_is_limited_to_the_executable_private_subnet_and_port() {
    let (_, args) = settings(Path::new(r"C:\Mana Teca\manateca.exe"), "TCP", 47641);
    assert!(args.contains(&OsString::from("profile=private")));
    assert!(args.contains(&OsString::from("remoteip=LocalSubnet")));
    assert!(args.contains(&OsString::from("localport=47641")));
    assert!(args.contains(&OsString::from(r"program=C:\Mana Teca\manateca.exe")));
}
