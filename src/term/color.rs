use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value")]
pub enum TerminalColor {
    Named(u8),
    Indexed(u8),
    Rgb(u8, u8, u8),
}

pub fn color(color: vt100::Color) -> TerminalColor {
    match color {
        vt100::Color::Default => TerminalColor::Named(0),
        vt100::Color::Idx(value) => TerminalColor::Indexed(value),
        vt100::Color::Rgb(red, green, blue) => TerminalColor::Rgb(red, green, blue),
    }
}
