use std::fmt;

/// Structured catalog load/validation failure. The catalog is rejected as a
/// whole — never partially — and the error names the offending theme or
/// icon-theme record so the startup log points at the record to fix
/// (spec: "Invalid catalog is rejected with the offending record named").
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogError {
    /// The catalog document the failure belongs to.
    pub document: &'static str,
    /// The offending theme or icon-theme id, when the failure is scoped to
    /// one record.
    pub record: Option<String>,
    /// What is wrong with the record (or document).
    pub message: String,
}

impl CatalogError {
    pub fn themes(record: Option<String>, message: impl Into<String>) -> Self {
        Self {
            document: "themes.json",
            record,
            message: message.into(),
        }
    }

    pub fn icon_themes(record: Option<String>, message: impl Into<String>) -> Self {
        Self {
            document: "icon-themes.json",
            record,
            message: message.into(),
        }
    }
}

impl fmt::Display for CatalogError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.record {
            Some(record) => write!(f, "{} record `{record}`: {}", self.document, self.message),
            None => write!(f, "{}: {}", self.document, self.message),
        }
    }
}

impl std::error::Error for CatalogError {}
