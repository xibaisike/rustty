pub const HISTORY_PAGE_MAGIC: &[u8; 3] = b"HPG";
pub const HISTORY_PAGE_VERSION: u8 = 2;
pub const SCREEN_SNAPSHOT_MAGIC: &[u8; 3] = b"SSN";
pub const SCREEN_SNAPSHOT_VERSION: u8 = 3;
pub const SCREEN_DIFF_MAGIC: &[u8; 3] = b"SDI";
pub const SCREEN_DIFF_VERSION: u8 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClientMode {
    Legacy,
    Lazy,
    CellDiff,
}
