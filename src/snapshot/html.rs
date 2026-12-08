//! Render terminal grids as self-contained HTML snapshot documents.

use crate::term::{HistoryCell, HistoryRow, ScreenSnapshot, TerminalColor};

/// Whether the snapshot is a visible-grid capture (`full`) or a pager
/// scroll-through (`deep`). Persisted as the document's
/// `<meta name="ttyx-snapshot:type">` tag.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SnapshotKind {
    Full,
    Deep,
}

impl SnapshotKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            SnapshotKind::Full => "full",
            SnapshotKind::Deep => "deep",
        }
    }

    pub fn from_str(value: &str) -> Option<Self> {
        match value {
            "full" => Some(SnapshotKind::Full),
            "deep" => Some(SnapshotKind::Deep),
            _ => None,
        }
    }
}

/// Render a session's visible grid (normal or alternate screen) as a
/// standalone HTML document.
pub fn render_snapshot(snapshot: &ScreenSnapshot, session: &str, kind: SnapshotKind) -> String {
    render_document(&snapshot.screen, session, snapshot.title.as_deref(), kind)
}

/// Render an arbitrary grid (already stitched for deep captures) as a
/// standalone HTML document.
pub fn render_document(
    rows: &[HistoryRow],
    session: &str,
    title: Option<&str>,
    kind: SnapshotKind,
) -> String {
    let mut out = String::with_capacity(4096 + rows.len() * 128);
    out.push_str("<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n");
    out.push_str("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n");
    out.push_str("<meta name=\"ttyx-snapshot:type\" content=\"");
    out.push_str(kind.as_str());
    out.push_str("\">\n<title>ttyx snapshot — ");
    escape_into(session, &mut out);
    out.push_str("</title>\n<style>");
    out.push_str(STYLESHEET);
    out.push_str("</style>\n</head>\n<body>\n<header class=\"snap-header\"><span class=\"snap-header__session\">");
    escape_into(session, &mut out);
    out.push_str("</span>");
    if let Some(title) = title.filter(|title| !title.is_empty()) {
        out.push_str("<span class=\"snap-header__title\">");
        escape_into(title, &mut out);
        out.push_str("</span>");
    }
    out.push_str("<span class=\"snap-header__badge\">");
    out.push_str(kind.as_str());
    out.push_str("</span></header>\n<div class=\"snap-grid\">");
    for row in rows {
        out.push_str("<div class=\"snap-row\">");
        render_row(row, &mut out);
        out.push_str("</div>");
    }
    out.push_str("</div>\n</body>\n</html>\n");
    out
}

/// The effective paint of one cell after applying inverse video.
#[derive(Clone, PartialEq, Eq)]
enum CssColor {
    /// Terminal default foreground/background.
    Default,
    /// One of the app's 16 named palette entries (1-based class index).
    Palette(u8),
    /// A resolved hex color from the xterm-256 table or a true-color value.
    Hex(String),
}

#[derive(Clone, PartialEq, Eq)]
struct RunStyle {
    fg: CssColor,
    bg: CssColor,
    bold: bool,
    dim: bool,
    italic: bool,
    underline: bool,
}

impl RunStyle {
    fn plain() -> Self {
        Self {
            fg: CssColor::Default,
            bg: CssColor::Default,
            bold: false,
            dim: false,
            italic: false,
            underline: false,
        }
    }

    fn is_plain(&self) -> bool {
        self == &Self::plain()
    }
}

fn cell_style(cell: &HistoryCell) -> RunStyle {
    let mut fg = css_color(&cell.fg);
    let mut bg = css_color(&cell.bg);
    if cell.inverse {
        std::mem::swap(&mut fg, &mut bg);
    }
    RunStyle {
        fg,
        bg,
        bold: cell.bold,
        dim: cell.dim,
        italic: cell.italic,
        underline: cell.underline,
    }
}

fn css_color(color: &TerminalColor) -> CssColor {
    match color {
        // vt100 reports the terminal default as Named(0); named entries
        // outside the 16-color palette are treated as default.
        TerminalColor::Named(value) if *value >= 1 && *value < 16 => CssColor::Palette(*value),
        TerminalColor::Named(_) => CssColor::Default,
        TerminalColor::Indexed(value) => {
            let (r, g, b) = xterm256(*value);
            CssColor::Hex(format!("#{r:02x}{g:02x}{b:02x}"))
        }
        TerminalColor::Rgb(r, g, b) => CssColor::Hex(format!("#{r:02x}{g:02x}{b:02x}")),
    }
}

/// Standard xterm 256-color table.
pub(crate) fn xterm256(index: u8) -> (u8, u8, u8) {
    const BASIC: [(u8, u8, u8); 16] = [
        (0x00, 0x00, 0x00),
        (0x80, 0x00, 0x00),
        (0x00, 0x80, 0x00),
        (0x80, 0x80, 0x00),
        (0x00, 0x00, 0x80),
        (0x80, 0x00, 0x80),
        (0x00, 0x80, 0x80),
        (0xc0, 0xc0, 0xc0),
        (0x80, 0x80, 0x80),
        (0xff, 0x00, 0x00),
        (0x00, 0xff, 0x00),
        (0xff, 0xff, 0x00),
        (0x00, 0x00, 0xff),
        (0xff, 0x00, 0xff),
        (0x00, 0xff, 0xff),
        (0xff, 0xff, 0xff),
    ];
    const CUBE_STEPS: [u8; 6] = [0, 95, 135, 175, 215, 255];
    match index {
        0..=15 => BASIC[index as usize],
        16..=231 => {
            let idx = index - 16;
            (
                CUBE_STEPS[(idx / 36) as usize],
                CUBE_STEPS[((idx / 6) % 6) as usize],
                CUBE_STEPS[(idx % 6) as usize],
            )
        }
        _ => {
            let level = 8 + 10 * (index - 232);
            (level, level, level)
        }
    }
}

fn render_row(row: &HistoryRow, out: &mut String) {
    // Drop trailing unstyled blank cells; the grid stays rectangular in
    // spirit without exporting hundreds of empty spans per row.
    let mut last = row.cells.len();
    while last > 0 {
        let cell = &row.cells[last - 1];
        let blank = cell.text.is_empty() || cell.text == " ";
        if blank && cell_style(cell).is_plain() {
            last -= 1;
        } else {
            break;
        }
    }

    let mut current: Option<RunStyle> = None;
    for cell in &row.cells[..last] {
        if cell.wide_continuation {
            continue;
        }
        let style = cell_style(cell);
        if current.as_ref() != Some(&style) {
            if current.is_some() {
                out.push_str("</span>");
            }
            open_span(&style, out);
            current = Some(style);
        }
        // Leading/interior spaces must survive HTML collapsing; the grid's
        // `white-space: pre` handles the rest.
        if cell.text.is_empty() {
            out.push(' ');
        } else {
            escape_into(&cell.text, out);
        }
    }
    if current.is_some() {
        out.push_str("</span>");
    }
}

fn open_span(style: &RunStyle, out: &mut String) {
    let mut class = String::new();
    let mut inline = String::new();
    if let CssColor::Palette(index) = style.fg {
        class.push_str(&format!(" s-f{index}"));
    } else if let CssColor::Hex(ref hex) = style.fg {
        inline.push_str(&format!("color:{hex};"));
    }
    if let CssColor::Palette(index) = style.bg {
        class.push_str(&format!(" s-b{index}"));
    } else if let CssColor::Hex(ref hex) = style.bg {
        inline.push_str(&format!("background-color:{hex};"));
    }
    if style.bold {
        class.push_str(" s-bold");
    }
    if style.dim {
        class.push_str(" s-dim");
    }
    if style.italic {
        class.push_str(" s-italic");
    }
    if style.underline {
        class.push_str(" s-underline");
    }
    out.push_str("<span");
    if !class.is_empty() {
        out.push_str(" class=\"");
        out.push_str(class.trim_start());
        out.push('"');
    }
    if !inline.is_empty() {
        out.push_str(" style=\"");
        out.push_str(&inline);
        out.push('"');
    }
    out.push('>');
}

fn escape_into(text: &str, out: &mut String) {
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
    }
}

/// Self-contained styling: the app's light palette by default with a dark
/// override so the export stays legible under either system theme. Named
/// (palette) colors ride CSS variables; indexed/true-color values are
/// resolved at export time and stay inline.
const STYLESHEET: &str = r#"
.snap-root-underlay{margin:0;padding:0;}
body{--snap-fg:#20252b;--snap-bg:#f8f9fa;--snap-border:#d0d5dd;--snap-muted:#5d6975;
--snap-p0:#20252b;--snap-p1:#b42318;--snap-p2:#286c00;--snap-p3:#8a6200;
--snap-p4:#175cd3;--snap-p5:#9e2fa6;--snap-p6:#087f8c;--snap-p7:#f8f9fa;
--snap-p8:#5d6975;--snap-p9:#d92d20;--snap-p10:#347c00;--snap-p11:#a87500;
--snap-p12:#2e76dc;--snap-p13:#ae3ab4;--snap-p14:#0b9aab;--snap-p15:#ffffff;}
@media (prefers-color-scheme: dark){
body{--snap-fg:#d2d2d2;--snap-bg:#2b2b2b;--snap-border:#4a4a4a;--snap-muted:#adadad;
--snap-p0:#000000;--snap-p1:#d81e00;--snap-p2:#5ea702;--snap-p3:#cfae00;
--snap-p4:#427ab3;--snap-p5:#89658e;--snap-p6:#00a7aa;--snap-p7:#dbded8;
--snap-p8:#686a66;--snap-p9:#f54235;--snap-p10:#99e343;--snap-p11:#fdeb61;
--snap-p12:#84b0d8;--snap-p13:#bc94b7;--snap-p14:#37e6e8;--snap-p15:#f1f1f0;}}
body{margin:0;background:var(--snap-bg);color:var(--snap-fg);
font:13px/1.25 ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;}
.snap-header{position:sticky;top:0;display:flex;align-items:baseline;gap:12px;
padding:8px 12px;background:var(--snap-bg);border-bottom:1px solid var(--snap-border);}
.snap-header__session{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.snap-header__title{flex:1 1 auto;min-width:0;color:var(--snap-muted);
white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.snap-header__badge{flex:none;font-size:11px;color:var(--snap-muted);
border:1px solid var(--snap-border);border-radius:4px;padding:0 4px;text-transform:uppercase;}
.snap-grid{padding:8px 12px;white-space:pre;}
.s-bold{font-weight:700;}
.s-dim{opacity:.55;}
.s-italic{font-style:italic;}
.s-underline{text-decoration:underline;}
.s-f0{color:var(--snap-p0);}.s-f1{color:var(--snap-p1);}.s-f2{color:var(--snap-p2);}
.s-f3{color:var(--snap-p3);}.s-f4{color:var(--snap-p4);}.s-f5{color:var(--snap-p5);}
.s-f6{color:var(--snap-p6);}.s-f7{color:var(--snap-p7);}.s-f8{color:var(--snap-p8);}
.s-f9{color:var(--snap-p9);}.s-f10{color:var(--snap-p10);}.s-f11{color:var(--snap-p11);}
.s-f12{color:var(--snap-p12);}.s-f13{color:var(--snap-p13);}.s-f14{color:var(--snap-p14);}
.s-f15{color:var(--snap-p15);}
.s-b0{background-color:var(--snap-p0);}.s-b1{background-color:var(--snap-p1);}
.s-b2{background-color:var(--snap-p2);}.s-b3{background-color:var(--snap-p3);}
.s-b4{background-color:var(--snap-p4);}.s-b5{background-color:var(--snap-p5);}
.s-b6{background-color:var(--snap-p6);}.s-b7{background-color:var(--snap-p7);}
.s-b8{background-color:var(--snap-p8);}.s-b9{background-color:var(--snap-p9);}
.s-b10{background-color:var(--snap-p10);}.s-b11{background-color:var(--snap-p11);}
.s-b12{background-color:var(--snap-p12);}.s-b13{background-color:var(--snap-p13);}
.s-b14{background-color:var(--snap-p14);}.s-b15{background-color:var(--snap-p15);}
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::term::HistoryRow;

    fn cell(text: &str, fg: TerminalColor, bg: TerminalColor) -> HistoryCell {
        HistoryCell {
            text: text.to_string(),
            width: 1,
            wide_continuation: false,
            fg,
            bg,
            bold: false,
            dim: false,
            italic: false,
            underline: false,
            inverse: false,
            stale: false,
        }
    }

    fn row(cells: Vec<HistoryCell>) -> HistoryRow {
        HistoryRow {
            wrapped: false,
            cells,
        }
    }

    #[test]
    fn meta_tag_marks_the_snapshot_type() {
        let full = render_document(
            &[row(vec![cell(
                "x",
                TerminalColor::Named(0),
                TerminalColor::Named(0),
            )])],
            "s",
            None,
            SnapshotKind::Full,
        );
        assert!(full.contains(r#"<meta name="ttyx-snapshot:type" content="full">"#));
        let deep = render_document(&[row(vec![])], "s", None, SnapshotKind::Deep);
        assert!(deep.contains(r#"<meta name="ttyx-snapshot:type" content="deep">"#));
    }

    #[test]
    fn document_has_stylesheet_title_session_and_kind_header() {
        let html = render_document(
            &[row(vec![cell(
                "hi",
                TerminalColor::Named(0),
                TerminalColor::Named(0),
            )])],
            "web-1",
            Some("man: ls(1)"),
            SnapshotKind::Deep,
        );
        assert!(html.contains("<title>ttyx snapshot — web-1</title>"));
        assert!(html.contains("snap-header__session\">web-1</span>"));
        assert!(html.contains("snap-header__title\">man: ls(1)</span>"));
        assert!(html.contains("snap-header__badge\">deep</span>"));
        // Self-contained: styles are inline and there are no external assets.
        assert!(html.contains("<style>"));
        assert!(!html.contains("http://") && !html.contains("https://"));
        assert!(!html.contains("src=") && !html.contains("href="));
    }

    #[test]
    fn named_colors_become_palette_classes() {
        let html = render_document(
            &[row(vec![cell(
                "R",
                TerminalColor::Named(1),
                TerminalColor::Named(4),
            )])],
            "s",
            None,
            SnapshotKind::Full,
        );
        assert!(
            html.contains(r#"<span class="s-f1 s-b4">R</span>"#),
            "{html}"
        );
        // Palette classes resolve through the embedded 16-color palette.
        assert!(html.contains(".s-f1{color:var(--snap-p1);}"));
        assert!(html.contains("--snap-p1:#b42318")); // light red
        assert!(html.contains("--snap-p1:#d81e00")); // dark red
    }

    #[test]
    fn indexed_colors_use_the_xterm_256_table() {
        let html = render_document(
            &[row(vec![cell(
                "X",
                TerminalColor::Indexed(242),
                TerminalColor::Indexed(196),
            )])],
            "s",
            None,
            SnapshotKind::Full,
        );
        assert!(
            html.contains("color:#6c6c6c;background-color:#ff0000"),
            "{html}"
        );
        // Basic 16 entries of the xterm table are honored as well.
        let html = render_document(
            &[row(vec![cell(
                "Y",
                TerminalColor::Indexed(1),
                TerminalColor::Named(0),
            )])],
            "s",
            None,
            SnapshotKind::Full,
        );
        assert!(html.contains("color:#800000"), "{html}");
    }

    #[test]
    fn rgb_colors_render_inline() {
        let html = render_document(
            &[row(vec![cell(
                "G",
                TerminalColor::Rgb(18, 52, 86),
                TerminalColor::Named(0),
            )])],
            "s",
            None,
            SnapshotKind::Full,
        );
        assert!(html.contains("color:#123456"), "{html}");
    }

    #[test]
    fn style_attributes_become_classes_and_inverse_swaps() {
        let mut styled = cell("B", TerminalColor::Named(0), TerminalColor::Named(0));
        styled.bold = true;
        styled.dim = true;
        styled.italic = true;
        styled.underline = true;
        let html = render_document(&[row(vec![styled])], "s", None, SnapshotKind::Full);
        assert!(html.contains("s-bold"), "{html}");
        assert!(html.contains("s-dim"), "{html}");
        assert!(html.contains("s-italic"), "{html}");
        assert!(html.contains("s-underline"), "{html}");

        let mut inverse = cell("I", TerminalColor::Named(1), TerminalColor::Named(2));
        inverse.inverse = true;
        let html = render_document(&[row(vec![inverse])], "s", None, SnapshotKind::Full);
        assert!(
            html.contains(r#"<span class="s-f2 s-b1">I</span>"#),
            "{html}"
        );
    }

    #[test]
    fn cell_text_is_escaped() {
        let html = render_document(
            &[row(vec![cell(
                "<a & \"b\">",
                TerminalColor::Named(0),
                TerminalColor::Named(0),
            )])],
            "s",
            Some("t<"),
            SnapshotKind::Full,
        );
        assert!(html.contains("&lt;a &amp; &quot;b&quot;&gt;"), "{html}");
        assert!(!html.contains("<a & \"b\">"));
        assert!(html.contains("t&lt;"), "{html}");
    }

    #[test]
    fn runs_group_adjacent_cells_and_trim_trailing_blank_unstyled() {
        let styled_a = cell("A", TerminalColor::Named(1), TerminalColor::Named(0));
        let styled_b = cell("B", TerminalColor::Named(1), TerminalColor::Named(0));
        let plain = cell(" ", TerminalColor::Named(0), TerminalColor::Named(0));
        let html = render_document(
            &[row(vec![
                styled_a,
                styled_b,
                plain.clone(),
                plain.clone(),
                plain,
            ])],
            "s",
            None,
            SnapshotKind::Full,
        );
        assert!(html.contains(r#"<span class="s-f1">AB</span>"#), "{html}");
        // Trailing plain blanks are trimmed rather than exported.
        assert!(!html.contains("AB "));
    }

    #[test]
    fn xterm_256_table_covers_cube_and_grayscale() {
        assert_eq!(xterm256(0), (0, 0, 0));
        assert_eq!(xterm256(9), (255, 0, 0));
        assert_eq!(xterm256(15), (255, 255, 255));
        assert_eq!(xterm256(16), (0, 0, 0));
        assert_eq!(xterm256(21), (0, 0, 255));
        assert_eq!(xterm256(196), (255, 0, 0));
        assert_eq!(xterm256(231), (255, 255, 255));
        assert_eq!(xterm256(232), (8, 8, 8));
        assert_eq!(xterm256(242), (108, 108, 108));
        assert_eq!(xterm256(255), (238, 238, 238));
    }
}
