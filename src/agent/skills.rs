//! Agent skill discovery, sanitized listing, and the bounded run index
//! (add-settings-dialog-sections design D8).
//!
//! Skill roots, in order:
//! - project (beneath the server's file root): `.agents/skills`, `.claude/skills`,
//!   `.pi/skills`;
//! - user (beneath `$HOME`): `.agents/skills`, `.claude/skills`, `.pi/agent/skills`.
//!
//! A skill is a direct child directory of a root containing a readable
//! `SKILL.md`. Discovery is read-only and bounded per root (500 entries) and
//! per manifest (64 KiB), so a pathological tree cannot stall a request.
//!
//! The browser only ever sees [`SkillListing`]: an opaque id, a display name,
//! a description, and two labels. Manifest paths live on [`Skill`] alone and
//! appear only in the server-built run index. The id is
//! `"{project|user}:{root-tag}:{dir}"` — stable across restarts and free of
//! any absolute path.
//!
//! Run injection format (`build_index`), prepended ahead of the composed
//! prompt as `index + "\n\n" + prompt`:
//!
//! ```text
//! ## Available skills
//! Load a skill's SKILL.md when its description matches the task.
//! - <name> — <description> (manifest: <absolute path>)
//! ```
//!
//! At most 20 entries / 4096 bytes, one line per entry, newlines collapsed. A
//! run with no skill ids gets its prompt back byte-identical.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Maximum directory entries inspected per root.
const MAX_ROOT_ENTRIES: usize = 500;
/// Maximum manifest bytes read per skill.
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MANIFEST: &str = "SKILL.md";
const MAX_NAME_CHARS: usize = 120;
const MAX_DESCRIPTION_CHARS: usize = 280;
/// Bound on the index entry count (spec "Bounded skills index").
pub const MAX_INDEX_ENTRIES: usize = 20;
/// Bound on the index byte length, including its heading and omission line.
pub const MAX_INDEX_BYTES: usize = 4096;

const INDEX_TITLE: &str = "## Available skills";
const INDEX_INTRO_LINE: &str = "Load a skill's SKILL.md when its description matches the task.";

/// One discovered skill, server-side only (the manifest path never leaves).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Skill {
    pub id: String,
    pub name: String,
    pub description: String,
    /// `project` or `user`.
    pub source: &'static str,
    /// The root this skill came from, as a label (never an absolute path).
    pub root_label: String,
    pub manifest_path: PathBuf,
}

/// The client-safe projection returned by `GET /api/agent/skills`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillListing {
    pub id: String,
    pub name: String,
    pub description: String,
    pub source: String,
    pub root_label: String,
}

impl From<&Skill> for SkillListing {
    fn from(skill: &Skill) -> Self {
        Self {
            id: skill.id.clone(),
            name: skill.name.clone(),
            description: skill.description.clone(),
            source: skill.source.to_string(),
            root_label: skill.root_label.clone(),
        }
    }
}

/// A run's skill ids that discovery could not resolve.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnknownSkills(pub Vec<String>);

impl std::fmt::Display for UnknownSkills {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "unknown skill id(s): {}", self.0.join(", "))
    }
}

struct RootSpec {
    source: &'static str,
    /// Path segments below the base directory.
    segments: &'static [&'static str],
    /// The label shown to the client for this root.
    label: &'static str,
}

const PROJECT_ROOTS: &[RootSpec] = &[
    RootSpec {
        source: "project",
        segments: &[".agents", "skills"],
        label: "project .agents/skills",
    },
    RootSpec {
        source: "project",
        segments: &[".claude", "skills"],
        label: "project .claude/skills",
    },
    RootSpec {
        source: "project",
        segments: &[".pi", "skills"],
        label: "project .pi/skills",
    },
];

const USER_ROOTS: &[RootSpec] = &[
    RootSpec {
        source: "user",
        segments: &[".agents", "skills"],
        label: "user ~/.agents/skills",
    },
    RootSpec {
        source: "user",
        segments: &[".claude", "skills"],
        label: "user ~/.claude/skills",
    },
    RootSpec {
        source: "user",
        segments: &[".pi", "agent", "skills"],
        label: "user ~/.pi/agent/skills",
    },
];

/// Discovery over a workspace root and a home directory. Both are optional so
/// a server without `--file-root` (or without `$HOME`) still works.
#[derive(Debug, Clone, Default)]
pub struct SkillService {
    workspace: Option<PathBuf>,
    home: Option<PathBuf>,
}

impl SkillService {
    /// Discovery for `workspace`, with the user roots from the ambient `$HOME`.
    pub fn new(workspace: Option<PathBuf>) -> Self {
        Self {
            workspace,
            home: std::env::var_os("HOME").map(PathBuf::from),
        }
    }

    /// Both bases explicit (tests never read the ambient `$HOME`).
    pub fn with_bases(workspace: Option<PathBuf>, home: Option<PathBuf>) -> Self {
        Self { workspace, home }
    }

    pub fn workspace(&self) -> Option<&Path> {
        self.workspace.as_deref()
    }

    fn root_dirs(&self) -> Vec<(&'static RootSpec, PathBuf)> {
        let mut roots = Vec::new();
        let mut push = |base: Option<&PathBuf>, specs: &'static [RootSpec]| {
            let Some(base) = base else { return };
            for spec in specs {
                let mut path = base.clone();
                for segment in spec.segments {
                    path.push(segment);
                }
                roots.push((spec, path));
            }
        };
        push(self.workspace.as_ref(), PROJECT_ROOTS);
        push(self.home.as_ref(), USER_ROOTS);
        roots
    }

    /// Every discovered skill in root order, each root alphabetically by
    /// directory name, deduplicated by id (the first root wins).
    pub fn discover(&self) -> Vec<Skill> {
        let mut skills = Vec::new();
        let mut seen = HashSet::new();
        for (spec, root) in self.root_dirs() {
            let mut names: Vec<String> = match std::fs::read_dir(&root) {
                Ok(entries) => entries
                    .filter_map(Result::ok)
                    .filter(|entry| entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false))
                    .filter_map(|entry| entry.file_name().into_string().ok())
                    .collect(),
                Err(_) => continue,
            };
            names.sort();
            names.truncate(MAX_ROOT_ENTRIES);
            for name in names {
                let manifest_path = root.join(&name).join(MANIFEST);
                let Some(text) = read_manifest(&manifest_path) else {
                    continue;
                };
                let id = format!("{}:{}:{}", spec.source, spec.segments[0], name);
                if !seen.insert(id.clone()) {
                    continue;
                }
                let frontmatter = parse_frontmatter(&text);
                skills.push(Skill {
                    id,
                    name: display_name(frontmatter.name.as_deref(), &name),
                    description: sanitize(
                        frontmatter.description.as_deref(),
                        MAX_DESCRIPTION_CHARS,
                    ),
                    source: spec.source,
                    root_label: spec.label.to_string(),
                    manifest_path,
                });
            }
        }
        skills
    }

    /// The client-safe listing.
    pub fn listing(&self) -> Vec<SkillListing> {
        self.discover().iter().map(SkillListing::from).collect()
    }

    /// Resolve run ids against a fresh discovery. Order follows the request;
    /// duplicates collapse. Any unknown id fails the whole resolution (spec
    /// "Unknown id is rejected"), so a vanished skill cannot silently drop.
    pub fn resolve(&self, ids: &[String]) -> Result<Vec<Skill>, UnknownSkills> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let discovered = self.discover();
        let mut resolved = Vec::new();
        let mut missing = Vec::new();
        for id in ids {
            if resolved.iter().any(|skill: &Skill| &skill.id == id) {
                continue;
            }
            match discovered.iter().find(|skill| &skill.id == id) {
                Some(skill) => resolved.push(skill.clone()),
                None => {
                    if !missing.contains(id) {
                        missing.push(id.clone());
                    }
                }
            }
        }
        if missing.is_empty() {
            Ok(resolved)
        } else {
            Err(UnknownSkills(missing))
        }
    }
}

/// The skills index for a run, or an empty string when nothing resolved.
pub fn build_index(skills: &[Skill]) -> String {
    if skills.is_empty() {
        return String::new();
    }
    let mut index = format!("{INDEX_TITLE}\n{INDEX_INTRO_LINE}");
    let mut included = 0usize;
    let mut overflow = false;
    for skill in skills {
        if included == MAX_INDEX_ENTRIES {
            overflow = true;
            break;
        }
        let line = index_line(skill);
        if index.len() + line.len() > MAX_INDEX_BYTES {
            overflow = true;
            break;
        }
        index.push_str(&line);
        included += 1;
    }
    if overflow {
        let omitted = skills.len().saturating_sub(included);
        let notice = format!("\n- {omitted} further skill(s) omitted from this index");
        if index.len() + notice.len() <= MAX_INDEX_BYTES {
            index.push_str(&notice);
        }
    }
    index
}

fn index_line(skill: &Skill) -> String {
    let name = collapse(&skill.name);
    let description = collapse(&skill.description);
    let manifest = collapse(&skill.manifest_path.display().to_string());
    if description.is_empty() {
        format!("\n- {name} (manifest: {manifest})")
    } else {
        format!("\n- {name} — {description} (manifest: {manifest})")
    }
}

/// `index + "\n\n" + prompt`, or the prompt untouched when there is no index.
pub fn prompt_with_skills(skills: &[Skill], prompt: &str) -> String {
    let index = build_index(skills);
    if index.is_empty() {
        prompt.to_string()
    } else {
        format!("{index}\n\n{prompt}")
    }
}

fn read_manifest(path: &Path) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_MANIFEST_BYTES {
        return None;
    }
    std::fs::read_to_string(path).ok()
}

#[derive(Debug, Default, PartialEq, Eq)]
struct Frontmatter {
    name: Option<String>,
    description: Option<String>,
}

/// A deliberately small parser: the leading `---` block, `key: value` lines,
/// surrounding quotes stripped. Block scalars are not interpreted (so a
/// description falls back to empty rather than leaking YAML syntax).
fn parse_frontmatter(text: &str) -> Frontmatter {
    let mut frontmatter = Frontmatter::default();
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return frontmatter;
    }
    for line in lines {
        let trimmed = line.trim();
        if trimmed == "---" {
            break;
        }
        let Some((key, value)) = trimmed.split_once(':') else {
            continue;
        };
        let value = unquote(value.trim());
        match key.trim() {
            "name" => frontmatter.name = Some(value),
            "description" => frontmatter.description = Some(value),
            _ => {}
        }
    }
    frontmatter
}

fn unquote(value: &str) -> String {
    let bytes = value.as_bytes();
    if bytes.len() >= 2 {
        let first = bytes[0];
        let last = bytes[bytes.len() - 1];
        if (first == b'"' && last == b'"') || (first == b'\'' && last == b'\'') {
            return value[1..value.len() - 1].to_string();
        }
    }
    value.to_string()
}

/// Control characters become spaces, then the text is capped with an ellipsis.
fn sanitize(value: Option<&str>, max_chars: usize) -> String {
    let Some(value) = value else {
        return String::new();
    };
    let cleaned: String = value
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let kept: String = trimmed.chars().take(max_chars).collect();
    format!("{}…", kept.trim_end())
}

fn display_name(declared: Option<&str>, directory: &str) -> String {
    let described = sanitize(declared, MAX_NAME_CHARS);
    if described.is_empty() {
        sanitize(Some(directory), MAX_NAME_CHARS)
    } else {
        described
    }
}

/// Newlines and runs of whitespace collapse to single spaces (index lines
/// must stay one line each).
fn collapse(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture {
        root: PathBuf,
        service: SkillService,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    fn fixture(tag: &str) -> Fixture {
        let root = std::env::temp_dir().join(format!(
            "ttyx-skills-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let workspace = root.join("workspace");
        let home = root.join("home");
        std::fs::create_dir_all(&workspace).unwrap();
        std::fs::create_dir_all(&home).unwrap();
        Fixture {
            root,
            service: SkillService::with_bases(Some(workspace), Some(home)),
        }
    }

    fn write_skill(root: &Path, dir: &str, manifest: &str) {
        let path = root.join(dir);
        std::fs::create_dir_all(&path).unwrap();
        std::fs::write(path.join(MANIFEST), manifest).unwrap();
    }

    fn project(fixture: &Fixture) -> PathBuf {
        fixture.root.join("workspace")
    }

    fn home(fixture: &Fixture) -> PathBuf {
        fixture.root.join("home")
    }

    #[test]
    fn lists_project_and_user_skills_in_root_order() {
        let fixture = fixture("order");
        write_skill(
            &project(&fixture).join(".pi/skills"),
            "zeta",
            "---\nname: Zeta\ndescription: last root, first project\n---\n",
        );
        write_skill(
            &project(&fixture).join(".agents/skills"),
            "alpha",
            "---\nname: Alpha\ndescription: first project root\n---\n",
        );
        write_skill(
            &home(&fixture).join(".agents/skills"),
            "impeccable",
            "---\nname: Impeccable\ndescription: design review\n---\n",
        );
        write_skill(
            &home(&fixture).join(".claude/skills"),
            "impeccable",
            "---\nname: Impeccable clone\ndescription: same name, other root\n---\n",
        );

        let skills = fixture.service.discover();
        let ids: Vec<&str> = skills.iter().map(|skill| skill.id.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "project:.agents:alpha",
                "project:.pi:zeta",
                "user:.agents:impeccable",
                "user:.claude:impeccable"
            ]
        );
        assert_eq!(skills[0].name, "Alpha");
        assert_eq!(skills[0].source, "project");
        assert!(skills[2].root_label.contains(".agents/skills"));

        // The listing exposes exactly five fields and no paths.
        let listing = fixture.service.listing();
        let json = serde_json::to_string(&listing).unwrap();
        assert!(!json.contains(fixture.root.to_str().unwrap()), "{json}");
        assert!(!json.contains("SKILL.md"), "{json}");
        for entry in &listing {
            assert!(!entry.id.contains(fixture.root.to_str().unwrap()));
        }
    }

    #[test]
    fn listing_always_uses_the_user_pi_root() {
        let fixture = fixture("user-pi");
        write_skill(
            &home(&fixture).join(".pi/agent/skills"),
            "openspec-apply",
            "---\nname: Apply\n---\n",
        );
        let skills = fixture.service.discover();
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].id, "user:.pi:openspec-apply");
        assert_eq!(skills[0].description, "");
    }

    #[test]
    fn missing_roots_and_missing_manifests_are_skipped() {
        let fixture = fixture("missing");
        // No roots at all.
        assert!(fixture.service.discover().is_empty());

        // A directory without a manifest is not a skill.
        std::fs::create_dir_all(project(&fixture).join(".pi/skills/not-a-skill")).unwrap();
        // A SKILL.md outside a known root is invisible.
        write_skill(&project(&fixture), "elsewhere", "---\nname: Nope\n---\n");
        assert!(fixture.service.discover().is_empty());
    }

    #[test]
    fn a_server_without_a_workspace_still_lists_user_skills() {
        let fixture = fixture("no-workspace");
        write_skill(
            &home(&fixture).join(".agents/skills"),
            "only-user",
            "---\nname: Only user\n---\n",
        );
        let service = SkillService::with_bases(None, Some(home(&fixture)));
        let skills = service.discover();
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].source, "user");
    }

    #[test]
    fn frontmatter_fallbacks_and_sanitization() {
        let fixture = fixture("sanitize");
        let root = project(&fixture).join(".pi/skills");
        write_skill(&root, "fallback-name", "no frontmatter at all\n# heading\n");
        let long_description = format!(
            "---\nname: \"Long\"\ndescription: '{}'\n---\n",
            "d".repeat(400)
        );
        write_skill(&root, "long-description", &long_description);
        write_skill(
            &root,
            "control-chars",
            "---\nname: \"Ta\tb\\u{0007}\"\ndescription: block\n  scalar: nope\n---\n",
        );

        let skills = fixture.service.discover();
        let by_id = |id: &str| {
            skills
                .iter()
                .find(|skill| skill.id == id)
                .unwrap_or_else(|| panic!("{id} missing"))
        };
        let fallback = by_id("project:.pi:fallback-name");
        assert_eq!(fallback.name, "fallback-name");
        assert_eq!(fallback.description, "");

        let long = by_id("project:.pi:long-description");
        assert_eq!(long.description.chars().count(), MAX_DESCRIPTION_CHARS + 1);
        assert!(long.description.ends_with('…'), "{}", long.description);

        let control = by_id("project:.pi:control-chars");
        assert!(!control.name.contains('\t'));
        // Block scalars are not interpreted: only the inline value is kept.
        assert_eq!(control.description, "block");

        // Non-UTF-8 manifests are skipped without failing the rest.
        let bad = root.join("bad-utf8");
        std::fs::create_dir_all(&bad).unwrap();
        std::fs::write(bad.join(MANIFEST), [0xff, 0xfe, 0x00]).unwrap();
        let skills = fixture.service.discover();
        assert!(!skills.iter().any(|skill| skill.id.ends_with("bad-utf8")));
        assert_eq!(skills.len(), 3);
    }

    #[test]
    fn long_names_are_capped() {
        let fixture = fixture("long-name");
        write_skill(
            &project(&fixture).join(".pi/skills"),
            "dir-name-that-is-not-used",
            &format!("---\nname: {}\n---\n", "n".repeat(200)),
        );
        let skills = fixture.service.discover();
        assert_eq!(skills[0].name.chars().count(), MAX_NAME_CHARS + 1);
        assert!(skills[0].name.ends_with('…'));
    }

    #[test]
    fn resolve_is_ordered_deduplicated_and_rejects_unknown_ids() {
        let fixture = fixture("resolve");
        write_skill(
            &project(&fixture).join(".pi/skills"),
            "one",
            "---\nname: One\n---\n",
        );
        write_skill(
            &project(&fixture).join(".pi/skills"),
            "two",
            "---\nname: Two\n---\n",
        );
        let ids = vec![
            "project:.pi:two".to_string(),
            "project:.pi:one".to_string(),
            "project:.pi:two".to_string(),
        ];
        let resolved = fixture.service.resolve(&ids).unwrap();
        let names: Vec<&str> = resolved.iter().map(|skill| skill.name.as_str()).collect();
        assert_eq!(names, vec!["Two", "One"]);

        let error = fixture
            .service
            .resolve(&["project:.pi:one".to_string(), "user:.pi:ghost".to_string()])
            .expect_err("unknown id");
        assert_eq!(error.0, vec!["user:.pi:ghost".to_string()]);

        // A vanished manifest (removed after listing) no longer resolves.
        std::fs::remove_file(project(&fixture).join(".pi/skills/one/SKILL.md")).unwrap();
        let error = fixture
            .service
            .resolve(&["project:.pi:one".to_string()])
            .expect_err("vanished");
        assert_eq!(error.0, vec!["project:.pi:one".to_string()]);
    }

    fn skill(index: usize) -> Skill {
        Skill {
            id: format!("project:.pi:s{index}"),
            name: format!("Skill {index}"),
            description: format!("description {index}"),
            source: "project",
            root_label: "project .pi/skills".to_string(),
            manifest_path: PathBuf::from(format!("/tmp/skills/s{index}/SKILL.md")),
        }
    }

    #[test]
    fn index_is_bounded_by_entry_count_with_an_omission_line() {
        let skills: Vec<Skill> = (0..30).map(skill).collect();
        let index = build_index(&skills);
        let entry_lines = index.lines().filter(|line| line.starts_with("- ")).count();
        // 20 entries + the omission line.
        assert_eq!(entry_lines, 21, "{index}");
        assert!(index.contains("10 further skill(s) omitted"));
        assert!(index.starts_with(&format!("{INDEX_TITLE}\n{INDEX_INTRO_LINE}")));
        assert!(index.len() <= MAX_INDEX_BYTES);
    }

    #[test]
    fn index_is_bounded_by_bytes_at_a_line_boundary() {
        let mut skills: Vec<Skill> = (0..20).map(skill).collect();
        for (index, entry) in skills.iter_mut().enumerate() {
            entry.description = format!("{index}-{}", "x".repeat(400));
        }
        let index = build_index(&skills);
        assert!(index.len() <= MAX_INDEX_BYTES, "{}", index.len());
        let last = index.lines().last().unwrap();
        assert!(last.contains("further skill(s) omitted"), "{last}");
        assert!(last.starts_with("- "));
        // Every line before the omission notice is a complete entry line.
        let lines: Vec<&str> = index.lines().collect();
        for line in &lines[2..lines.len() - 1] {
            assert!(line.starts_with("- "), "{line}");
            assert!(line.ends_with(')'), "{line}");
        }
        assert!(
            lines.len() > 2 && lines.len() <= MAX_INDEX_ENTRIES + 2,
            "{index}"
        );
        assert!(
            index.len() > MAX_INDEX_BYTES - 500,
            "budget used: {}",
            index.len()
        );
    }

    #[test]
    fn index_lines_collapse_newlines_and_the_prompt_is_otherwise_unchanged() {
        let mut entry = skill(0);
        entry.name = "Multi\nline".to_string();
        entry.description = "first\nsecond\r\nthird".to_string();
        let index = build_index(std::slice::from_ref(&entry));
        assert!(
            index.contains("- Multi line — first second third (manifest: "),
            "{index}"
        );
        assert_eq!(index.lines().count(), 3, "{index}");

        let prompt = "do the thing\nkeep this\n";
        let composed = prompt_with_skills(std::slice::from_ref(&entry), prompt);
        assert!(composed.starts_with(&index));
        assert!(composed.ends_with(prompt));
        assert_eq!(composed, format!("{index}\n\n{prompt}"));
    }

    #[test]
    fn an_anonymous_run_prompt_is_byte_identical() {
        let prompt = "compose me exactly  \n\twith odd spacing";
        assert_eq!(prompt_with_skills(&[], prompt), prompt);
        assert_eq!(build_index(&[]), "");
    }

    #[test]
    fn the_header_names_the_load_rule() {
        assert!(INDEX_INTRO_LINE.starts_with("Load a skill's SKILL.md"));
    }
}
