//! SFTP v3 wire fields, reply decoding and status messages.

use super::{SftpAttrs, SftpEntry};
use crate::error::coded_detail;
use napi::Error;

pub(super) const INIT: u8 = 1;
pub(super) const VERSION: u8 = 2;
pub(super) const OPEN: u8 = 3;
pub(super) const CLOSE: u8 = 4;
pub(super) const READ: u8 = 5;
pub(super) const WRITE: u8 = 6;
pub(super) const LSTAT: u8 = 7;
pub(super) const FSTAT: u8 = 8;
pub(super) const SETSTAT: u8 = 9;
pub(super) const FSETSTAT: u8 = 10;
pub(super) const OPENDIR: u8 = 11;
pub(super) const READDIR: u8 = 12;
pub(super) const REMOVE: u8 = 13;
pub(super) const MKDIR: u8 = 14;
pub(super) const RMDIR: u8 = 15;
pub(super) const REALPATH: u8 = 16;
pub(super) const STAT: u8 = 17;
pub(super) const RENAME: u8 = 18;
pub(super) const READLINK: u8 = 19;
pub(super) const EXTENDED: u8 = 200;
pub(super) const STATUS: u8 = 101;
const HANDLE: u8 = 102;
pub(super) const DATA: u8 = 103;
const NAME: u8 = 104;
const ATTRS: u8 = 105;
const EXTENDED_REPLY: u8 = 201;

pub(super) const STATUS_OK: u32 = 0;
pub(super) const STATUS_EOF: u32 = 1;

const ATTR_SIZE: u32 = 0x1;
const ATTR_UIDGID: u32 = 0x2;
const ATTR_PERMISSIONS: u32 = 0x4;
const ATTR_ACMODTIME: u32 = 0x8;
const ATTR_EXTENDED: u32 = 0x8000_0000;

pub(super) enum Reply {
    Status { code: u32, message: String },
    Handle(Vec<u8>),
    Data(Vec<u8>),
    Name(Vec<SftpEntry>),
    Attrs(SftpAttrs),
    Extended,
}

pub(super) struct Reader<'a> {
    pub(super) rest: &'a [u8],
}

impl<'a> Reader<'a> {
    pub(super) fn u32(&mut self) -> Option<u32> {
        let (head, rest) = self.rest.split_at_checked(4)?;
        self.rest = rest;
        Some(u32::from_be_bytes(head.try_into().ok()?))
    }

    pub(super) fn u64(&mut self) -> Option<u64> {
        let (head, rest) = self.rest.split_at_checked(8)?;
        self.rest = rest;
        Some(u64::from_be_bytes(head.try_into().ok()?))
    }

    pub(super) fn string(&mut self) -> Option<&'a [u8]> {
        let length = self.u32()? as usize;
        let (head, rest) = self.rest.split_at_checked(length)?;
        self.rest = rest;
        Some(head)
    }

    pub(super) fn text(&mut self) -> Option<String> {
        Some(String::from_utf8_lossy(self.string()?).into_owned())
    }

    pub(super) fn attrs(&mut self) -> Option<SftpAttrs> {
        let flags = self.u32()?;
        let mut attrs = SftpAttrs::default();
        if flags & ATTR_SIZE != 0 {
            attrs.size = Some(self.u64()? as f64);
        }
        if flags & ATTR_UIDGID != 0 {
            attrs.uid = Some(self.u32()?);
            attrs.gid = Some(self.u32()?);
        }
        if flags & ATTR_PERMISSIONS != 0 {
            attrs.mode = Some(self.u32()?);
        }
        if flags & ATTR_ACMODTIME != 0 {
            attrs.atime = Some(self.u32()?);
            attrs.mtime = Some(self.u32()?);
        }
        if flags & ATTR_EXTENDED != 0 {
            for _ in 0..self.u32()? {
                self.string()?;
                self.string()?;
            }
        }
        Some(attrs)
    }
}

pub(super) fn put_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_be_bytes());
}

pub(super) fn put_u64(out: &mut Vec<u8>, value: u64) {
    out.extend_from_slice(&value.to_be_bytes());
}

pub(super) fn put_string(out: &mut Vec<u8>, value: &[u8]) {
    put_u32(out, value.len() as u32);
    out.extend_from_slice(value);
}

pub(super) fn put_attrs(out: &mut Vec<u8>, attrs: Option<&SftpAttrs>) {
    let Some(attrs) = attrs else {
        put_u32(out, 0);
        return;
    };
    let mut flags = 0;
    if attrs.size.is_some() {
        flags |= ATTR_SIZE;
    }
    if attrs.uid.is_some() && attrs.gid.is_some() {
        flags |= ATTR_UIDGID;
    }
    if attrs.mode.is_some() {
        flags |= ATTR_PERMISSIONS;
    }
    if attrs.atime.is_some() && attrs.mtime.is_some() {
        flags |= ATTR_ACMODTIME;
    }
    put_u32(out, flags);
    if let Some(size) = attrs.size {
        put_u64(out, size as u64);
    }
    if let (Some(uid), Some(gid)) = (attrs.uid, attrs.gid) {
        put_u32(out, uid);
        put_u32(out, gid);
    }
    if let Some(mode) = attrs.mode {
        put_u32(out, mode);
    }
    if let (Some(atime), Some(mtime)) = (attrs.atime, attrs.mtime) {
        put_u32(out, atime);
        put_u32(out, mtime);
    }
}

pub(super) fn parse_reply(kind: u8, body: &[u8]) -> Option<Reply> {
    let mut reader = Reader { rest: body };
    Some(match kind {
        STATUS => {
            let code = reader.u32()?;
            // The oldest servers send the code alone.
            let message = reader.text().unwrap_or_default();
            Reply::Status { code, message }
        }
        HANDLE => Reply::Handle(reader.string()?.to_vec()),
        DATA => Reply::Data(reader.string()?.to_vec()),
        NAME => {
            let count = reader.u32()?;
            let mut entries = Vec::with_capacity(count.min(4096) as usize);
            for _ in 0..count {
                entries.push(SftpEntry {
                    name: reader.text()?,
                    longname: reader.text()?,
                    attrs: reader.attrs()?,
                });
            }
            Reply::Name(entries)
        }
        ATTRS => Reply::Attrs(reader.attrs()?),
        EXTENDED_REPLY => Reply::Extended,
        _ => return None,
    })
}

fn status_text(code: u32) -> &'static str {
    match code {
        1 => "End of file",
        2 => "No such file",
        3 => "Permission denied",
        4 => "Failure",
        5 => "Bad message",
        6 => "No connection",
        7 => "Connection lost",
        8 => "Operation unsupported",
        _ => "Unknown status",
    }
}

pub(super) fn status_error(code: u32, message: &str) -> Error {
    let text = if message.is_empty() {
        status_text(code)
    } else {
        message
    };
    coded_detail("SFTP_STATUS", code, text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attributes_survive_a_round_trip() {
        let attrs = SftpAttrs {
            size: Some(5_000_000_000.0),
            uid: Some(1000),
            gid: Some(100),
            mode: Some(0o100644),
            atime: Some(1),
            mtime: Some(1_760_000_000),
        };
        let mut wire = Vec::new();
        put_attrs(&mut wire, Some(&attrs));
        let parsed = Reader { rest: &wire }.attrs().unwrap();
        assert_eq!(parsed.size, attrs.size);
        assert_eq!(parsed.mode, attrs.mode);
        assert_eq!(parsed.mtime, attrs.mtime);
        assert_eq!((parsed.uid, parsed.gid), (attrs.uid, attrs.gid));
    }

    #[test]
    fn a_status_without_a_message_still_parses() {
        let reply = parse_reply(STATUS, &2u32.to_be_bytes()).unwrap();
        assert!(matches!(reply, Reply::Status { code: 2, message } if message.is_empty()));
        assert!(status_error(2, "").reason.contains("No such file"));
    }

    #[test]
    fn a_directory_reply_needs_every_field_of_every_entry() {
        let mut wire = Vec::new();
        put_u32(&mut wire, 2);
        for name in [b"one", b"two"] {
            put_string(&mut wire, name);
            put_string(&mut wire, b"");
            put_attrs(&mut wire, None);
        }
        for end in 0..wire.len() {
            assert!(parse_reply(NAME, &wire[..end]).is_none());
        }
        let Some(Reply::Name(entries)) = parse_reply(NAME, &wire) else {
            panic!("complete directory listing was rejected");
        };
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "one");
        assert_eq!(entries[1].name, "two");
    }

    #[test]
    fn handles_are_opaque_bytes_and_truncated_handles_are_rejected() {
        let bytes = [0, 0xff, 0x80];
        let mut wire = Vec::new();
        put_string(&mut wire, &bytes);
        assert!(
            matches!(parse_reply(HANDLE, &wire), Some(Reply::Handle(handle)) if handle == bytes)
        );
        wire.pop();
        assert!(parse_reply(HANDLE, &wire).is_none());
    }
}
