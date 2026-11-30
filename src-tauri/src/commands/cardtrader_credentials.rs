use crate::error::{AppError, AppResult};

pub const MAX_TOKEN_BYTES: usize = 2560;

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{io, ptr, slice};
    use windows_sys::Win32::{
        Foundation::ERROR_NOT_FOUND,
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
            CRED_TYPE_GENERIC,
        },
    };

    const TARGET: &str = "com.mtgcollectionmanager.desktop/CardTrader";

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn error() -> AppError {
        AppError::Internal("Gestione credenziali di Windows non disponibile.".into())
    }

    fn read_target(target: &str) -> AppResult<Option<String>> {
        let mut credential = ptr::null_mut();
        let target = wide(target);
        // CredReadW allocates the returned structure and its blob together.
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) } == 0 {
            return if io::Error::last_os_error().raw_os_error() == Some(ERROR_NOT_FOUND as i32) {
                Ok(None)
            } else {
                Err(error())
            };
        }
        let value = unsafe {
            let record = &*credential;
            let size = record.CredentialBlobSize as usize;
            let value = if record.CredentialBlob.is_null() || !(1..=MAX_TOKEN_BYTES).contains(&size)
            {
                Err(error())
            } else {
                std::str::from_utf8(slice::from_raw_parts(record.CredentialBlob, size))
                    .map(str::to_owned)
                    .map_err(|_| error())
            };
            CredFree(credential.cast());
            value
        };
        value.map(Some)
    }

    fn write_target(target: &str, token: &str) -> AppResult<()> {
        let mut target = wide(target);
        let mut username = wide("CardTrader API");
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            CredentialBlob: token.as_ptr().cast_mut(),
            CredentialBlobSize: token.len() as u32,
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            UserName: username.as_mut_ptr(),
            ..Default::default()
        };
        // Windows copies the blob during this call.
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(error());
        }
        Ok(())
    }

    fn delete_target(target: &str) -> AppResult<()> {
        if unsafe { CredDeleteW(wide(target).as_ptr(), CRED_TYPE_GENERIC, 0) } != 0
            || io::Error::last_os_error().raw_os_error() == Some(ERROR_NOT_FOUND as i32)
        {
            return Ok(());
        }
        Err(error())
    }

    pub fn read() -> AppResult<Option<String>> {
        read_target(TARGET)
    }
    pub fn write(token: &str) -> AppResult<()> {
        write_target(TARGET, token)
    }
    pub fn delete() -> AppResult<()> {
        delete_target(TARGET)
    }

    #[cfg(test)]
    #[test]
    fn credential_manager_persists_replaces_and_disconnects() {
        let target = format!("{TARGET}/test/{}", uuid::Uuid::new_v4());
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = delete_target(&self.0);
            }
        }
        let test = Cleanup(target);
        assert!(read_target(&test.0).unwrap().is_none());
        write_target(&test.0, "example-token-1").unwrap();
        assert!(read_target(&test.0)
            .unwrap()
            .is_some_and(|value| value == "example-token-1"));
        write_target(&test.0, "example-token-2").unwrap();
        assert!(read_target(&test.0)
            .unwrap()
            .is_some_and(|value| value == "example-token-2"));
        delete_target(&test.0).unwrap();
        assert!(read_target(&test.0).unwrap().is_none());
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    use std::sync::Mutex;

    static SESSION_TOKEN: Mutex<Option<String>> = Mutex::new(None);

    pub fn read() -> AppResult<Option<String>> {
        Ok(SESSION_TOKEN.lock().unwrap().clone())
    }
    pub fn write(token: &str) -> AppResult<()> {
        *SESSION_TOKEN.lock().unwrap() = Some(token.to_owned());
        Ok(())
    }
    pub fn delete() -> AppResult<()> {
        *SESSION_TOKEN.lock().unwrap() = None;
        Ok(())
    }
}

pub use platform::{delete, read, write};
