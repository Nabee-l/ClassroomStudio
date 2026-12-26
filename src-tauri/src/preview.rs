use mime_guess::MimeGuess;
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tiny_http::{Header, Request, Response, Server, StatusCode};
use url::Url;

#[derive(Default)]
pub struct PreviewState {
    active: Mutex<Option<ActivePreview>>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryDraft {
    pub relative_path: String,
    pub baseline: String,
    pub content: String,
    pub saved_at_ms: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoveryRecord {
    version: u8,
    project_root: String,
    relative_path: String,
    baseline: String,
    content: String,
    saved_at_ms: u64,
}

struct ActivePreview {
    server: Arc<Server>,
    root: PathBuf,
    project: PreviewProject,
}

#[derive(Default, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PresentationSettings {
    #[serde(default = "settings_version")]
    version: u8,
    #[serde(default)]
    slide_selector: Option<String>,
}

fn settings_version() -> u8 { 1 }

impl PresentationSettings {
    fn load(root: &Path) -> Result<Self, String> {
        let path = settings_path(root)?;
        if !path.exists() { return Ok(Self::default()); }
        let contents = fs::read_to_string(&path).map_err(|error| format!("Could not read presentation settings: {error}"))?;
        serde_json::from_str(&contents).map_err(|error| format!("Presentation settings are invalid: {error}"))
    }

    fn save(root: &Path, selector: String) -> Result<(), String> {
        if selector.len() > 2048 { return Err("Slide selector is too long (maximum 2048 bytes).".to_string()); }
        let mut settings = Self::load(root)?;
        settings.version = settings_version();
        settings.slide_selector = if selector.trim().is_empty() { None } else { Some(selector.trim().to_string()) };
        let directory = root.join(".classroom");
        fs::create_dir_all(&directory).map_err(|error| format!("Could not create project settings folder: {error}"))?;
        let path = settings_path(root)?;
        let contents = serde_json::to_vec_pretty(&settings).map_err(|error| error.to_string())?;
        fs::write(path, contents).map_err(|error| format!("Could not save presentation settings: {error}"))
    }
}

fn settings_path(root: &Path) -> Result<PathBuf, String> {
    let directory = root.join(".classroom");
    let file = directory.join("presentation.json");
    if let Ok(metadata) = fs::symlink_metadata(&directory) {
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err("Project settings folder must be a regular directory inside the project.".to_string());
        }
        let canonical = directory.canonicalize().map_err(|error| error.to_string())?;
        if !canonical.starts_with(root) { return Err("Project settings folder escapes the selected project.".to_string()); }
    }
    if let Ok(metadata) = fs::symlink_metadata(&file) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err("Project settings file must be a regular file inside the project.".to_string());
        }
        let canonical = file.canonicalize().map_err(|error| error.to_string())?;
        if !canonical.starts_with(root) { return Err("Project settings file escapes the selected project.".to_string()); }
    }
    Ok(file)
}

impl PreviewState {
    pub fn replace(&self, server: Arc<Server>, root: PathBuf, project: PreviewProject) {
        let mut current = self.active.lock().expect("preview state mutex poisoned");
        if let Some(previous) = current.replace(ActivePreview { server, root, project }) {
            previous.server.unblock();
        }
    }

    pub fn active_project(&self) -> Result<PreviewProject, String> {
        let current = self.active.lock().map_err(|_| "Preview state is unavailable.".to_string())?;
        current.as_ref().map(|active| active.project.clone()).ok_or_else(|| "No presentation is currently open.".to_string())
    }

    pub fn save_selector(&self, selector: String) -> Result<(), String> {
        let current = self.active.lock().map_err(|_| "Preview state is unavailable.".to_string())?;
        let active = current.as_ref().ok_or_else(|| "Open a presentation before saving settings.".to_string())?;
        PresentationSettings::save(&active.root, selector)
    }

    pub fn read_source(&self, relative_path: &str) -> Result<String, String> {
        let root = {
            let current = self.active.lock().map_err(|_| "Preview state is unavailable.".to_string())?;
            current.as_ref().ok_or_else(|| "Open a presentation before reading source.".to_string())?.root.clone()
        };
        let path = resolve_source_path(&root, relative_path)?;
        fs::read_to_string(path).map_err(|error| format!("Could not read source file: {error}"))
    }

    pub fn save_source(&self, relative_path: &str, expected_content: &str, content: &str) -> Result<(), String> {
        if expected_content.len() > 16 * 1024 * 1024 || content.len() > 16 * 1024 * 1024 {
            return Err("Source file exceeds the supported 16 MiB editing limit.".to_string());
        }
        let root = {
            let current = self.active.lock().map_err(|_| "Preview state is unavailable.".to_string())?;
            current.as_ref().ok_or_else(|| "Open a presentation before saving source.".to_string())?.root.clone()
        };
        let path = resolve_source_path(&root, relative_path)?;
        let current = fs::read_to_string(&path).map_err(|error| format!("Could not verify source before saving: {error}"))?;
        validate_source_snapshot(expected_content, &current)?;
        write_source_atomically(&path, content)
    }

    pub fn save_recovery_draft(&self, app_data: &Path, relative_path: &str, baseline: &str, content: &str) -> Result<RecoveryDraft, String> {
        if baseline.len() > 16 * 1024 * 1024 || content.len() > 16 * 1024 * 1024 || content == baseline {
            return Err("Recovery draft is empty or exceeds the supported source size.".to_string());
        }
        let root = self.active_root("Open a presentation before saving a recovery draft.")?;
        let source = resolve_source_path(&root, relative_path)?;
        if !is_editable_source(&source) { return Err("Recovery is supported only for HTML, CSS, and JavaScript source files.".to_string()); }
        let root_key = root.to_string_lossy().to_string();
        let path = recovery_record_path(app_data, &root_key, relative_path)?;
        if path.exists() {
            let existing = read_recovery_record(&path)?;
            if existing.project_root != root_key || existing.relative_path != relative_path {
                return Err("Recovery storage key collision; existing recovery data was preserved.".to_string());
            }
        }
        let saved_at_ms = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis().min(u64::MAX as u128) as u64;
        let record = RecoveryRecord { version: 1, project_root: root_key, relative_path: relative_path.to_string(), baseline: baseline.to_string(), content: content.to_string(), saved_at_ms };
        let json = serde_json::to_string(&record).map_err(|error| format!("Could not serialize recovery draft: {error}"))?;
        if json.len() > 32 * 1024 * 1024 { return Err("Recovery draft exceeds the supported storage size.".to_string()); }
        write_source_atomically(&path, &json)?;
        Ok(RecoveryDraft { relative_path: record.relative_path, baseline: record.baseline, content: record.content, saved_at_ms })
    }

    pub fn list_recovery_drafts(&self, app_data: &Path) -> Result<Vec<RecoveryDraft>, String> {
        let root = self.active_root("Open a presentation before loading recovery data.")?;
        let root_key = root.to_string_lossy().to_string();
        let directory = recovery_directory(app_data)?;
        if !directory.exists() { return Ok(Vec::new()); }
        let mut drafts = Vec::new();
        for entry in fs::read_dir(&directory).map_err(|error| format!("Could not inspect recovery folder: {error}"))? {
            let entry = entry.map_err(|error| format!("Could not inspect recovery entry: {error}"))?;
            let path = entry.path();
            if !entry.file_name().to_string_lossy().starts_with("recovery-") { continue; }
            let record = read_recovery_record(&path)?;
            if record.project_root != root_key { continue; }
            let relative = Path::new(&record.relative_path);
            if !is_safe_relative_path(relative) || !is_editable_source(relative) {
                return Err("Recovery data contains an unsupported source path.".to_string());
            }
            drafts.push(RecoveryDraft { relative_path: record.relative_path, baseline: record.baseline, content: record.content, saved_at_ms: record.saved_at_ms });
        }
        drafts.sort_by_key(|draft| draft.saved_at_ms);
        Ok(drafts)
    }

    pub fn delete_recovery_draft(&self, app_data: &Path, relative_path: &str) -> Result<(), String> {
        let root = self.active_root("Open a presentation before clearing recovery data.")?;
        let relative = Path::new(relative_path);
        if !is_safe_relative_path(relative) || !is_editable_source(relative) { return Err("Recovery path must reference a supported project-relative source file.".to_string()); }
        let root_key = root.to_string_lossy().to_string();
        let path = recovery_record_path(app_data, &root_key, relative_path)?;
        if !path.exists() { return Ok(()); }
        let record = read_recovery_record(&path)?;
        if record.project_root != root_key || record.relative_path != relative_path {
            return Err("Recovery data does not match the active project and source file.".to_string());
        }
        fs::remove_file(path).map_err(|error| format!("Could not clear saved recovery data: {error}"))
    }

    pub fn read_annotation_document(&self, relative_path: &str, slide_index: usize) -> Result<Option<String>, String> {
        let root = self.active_root("Open a presentation before loading annotations.")?;
        let slide = resolve_source_path(&root, relative_path)?;
        if !is_html(&slide) || slide_index > 10_000 {
            return Err("Annotation identity must reference an HTML slide and a supported slide index.".to_string());
        }
        let Some(path) = annotation_document_path(&root, relative_path, slide_index, false)? else { return Ok(None); };
        read_annotation_file(&path, relative_path, slide_index)
    }

    pub fn save_annotation_document(&self, relative_path: &str, slide_index: usize, content: &str) -> Result<(), String> {
        let root = self.active_root("Open a presentation before saving annotations.")?;
        let slide = resolve_source_path(&root, relative_path)?;
        if !is_html(&slide) || slide_index > 10_000 || content.len() > 10 * 1024 * 1024 {
            return Err("Annotation document exceeds the supported slide or size limits.".to_string());
        }
        validate_annotation_document(content, relative_path, slide_index)?;
        let path = annotation_document_path(&root, relative_path, slide_index, true)?
            .ok_or_else(|| "Annotation storage could not be prepared.".to_string())?;
        reject_annotation_symlink(&path)?;
        if path.exists() {
            let existing = fs::read_to_string(&path).map_err(|error| format!("Could not verify existing annotations: {error}"))?;
            validate_annotation_document(&existing, relative_path, slide_index)?;
        }
        write_source_atomically(&path, content)
    }

    fn active_root(&self, message: &str) -> Result<PathBuf, String> {
        let current = self.active.lock().map_err(|_| "Preview state is unavailable.".to_string())?;
        current.as_ref().map(|active| active.root.clone()).ok_or_else(|| message.to_string())
    }

    pub fn apply_visual_source_patches(&self, relative_path: &str, expected_content: &str, patches: Vec<SourcePatch>) -> Result<String, String> {
        let root = {
            let current = self.active.lock().map_err(|_| "Preview state is unavailable.".to_string())?;
            current.as_ref().ok_or_else(|| "Open a presentation before saving visual edits.".to_string())?.root.clone()
        };
        let relative = Path::new(relative_path);
        if !is_html(relative) {
            return Err("Visual edits can only be saved to an HTML slide source.".to_string());
        }
        if expected_content.len() > 16 * 1024 * 1024 || patches.len() > 256 {
            return Err("Visual edit request exceeds the supported size.".to_string());
        }
        let patch_bytes = patches.iter().try_fold(0usize, |total, patch| {
            total.checked_add(patch.expected.len())?.checked_add(patch.replacement.len())
        }).ok_or_else(|| "Visual edit request exceeds the supported size.".to_string())?;
        if patch_bytes > 16 * 1024 * 1024 {
            return Err("Visual edit request exceeds the supported size.".to_string());
        }
        let path = resolve_source_path(&root, relative_path)?;
        let current = fs::read_to_string(&path).map_err(|error| format!("Could not verify visual edit source: {error}"))?;
        if current != expected_content {
            return Err("The source file changed outside ClassroomStudio. Reload it before saving visual edits.".to_string());
        }
        let updated = apply_source_patches(&current, patches)?;
        write_source_atomically(&path, &updated)?;
        Ok(updated)
    }
}

fn annotation_document_path(root: &Path, relative_path: &str, slide_index: usize, create: bool) -> Result<Option<PathBuf>, String> {
    let canonical_root = root.canonicalize().map_err(|error| format!("Could not resolve project root: {error}"))?;
    let classroom = canonical_root.join(".classroom");
    if let Ok(metadata) = fs::symlink_metadata(&classroom) {
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err("Project annotation storage must be a regular directory inside the project.".to_string());
        }
    } else if create {
        fs::create_dir(&classroom).map_err(|error| format!("Could not create project annotation storage: {error}"))?;
    } else {
        return Ok(None);
    }
    let canonical_classroom = classroom.canonicalize().map_err(|error| format!("Could not resolve project annotation storage: {error}"))?;
    if !canonical_classroom.starts_with(&canonical_root) {
        return Err("Project annotation storage escapes the selected project.".to_string());
    }
    let directory = canonical_classroom.join("annotations");
    if let Ok(metadata) = fs::symlink_metadata(&directory) {
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err("Annotation directory must be a regular folder inside project metadata.".to_string());
        }
    } else if create {
        fs::create_dir(&directory).map_err(|error| format!("Could not create annotation directory: {error}"))?;
    } else {
        return Ok(None);
    }
    let canonical_directory = directory.canonicalize().map_err(|error| format!("Could not resolve annotation directory: {error}"))?;
    if !canonical_directory.starts_with(&canonical_classroom) {
        return Err("Annotation directory escapes project metadata.".to_string());
    }
    let identity = format!("{}\0{}", relative_path.replace('\\', "/"), slide_index);
    let mut first = 0xcbf29ce484222325u64;
    let mut second = 0x84222325cbf29ce4u64;
    for (index, byte) in identity.bytes().enumerate() {
        first = (first ^ u64::from(byte)).wrapping_mul(0x100000001b3);
        second = (second ^ u64::from(byte).wrapping_add(index as u64)).wrapping_mul(0x100000001b3).rotate_left(13);
    }
    Ok(Some(canonical_directory.join(format!("{first:016x}{second:016x}.json"))))
}

fn reject_annotation_symlink(path: &Path) -> Result<(), String> {
    if let Ok(metadata) = fs::symlink_metadata(path) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err("Annotation storage target must be a regular project file.".to_string());
        }
    }
    Ok(())
}

fn read_annotation_file(path: &Path, relative_path: &str, slide_index: usize) -> Result<Option<String>, String> {
    reject_annotation_symlink(path)?;
    let content = match fs::read_to_string(path) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read annotations for '{relative_path}' (slide {slide_index}): {error}")),
    };
    validate_annotation_document(&content, relative_path, slide_index)?;
    Ok(Some(content))
}

fn validate_annotation_document(content: &str, relative_path: &str, slide_index: usize) -> Result<(), String> {
    let document: serde_json::Value = serde_json::from_str(content).map_err(|_| "Annotation data must be valid JSON.".to_string())?;
    let marks = document.get("marks").and_then(serde_json::Value::as_array);
    let point_count = marks.and_then(|marks| marks.iter().try_fold(0usize, |total, mark| {
        let points = mark.get("points")?.as_array()?;
        if points.len() > 20_000 { return None; }
        total.checked_add(points.len())
    }));
    let marks_valid = marks.map_or(false, |items| items.iter().all(valid_annotation_mark));
    let coordinate_space_valid = document.get("coordinateSpace").map_or(true, |space| space.as_str() == Some("slide"));
    if document.get("version").and_then(serde_json::Value::as_u64) != Some(1)
        || document.get("slidePath").and_then(serde_json::Value::as_str) != Some(relative_path)
        || document.get("slideIndex").and_then(serde_json::Value::as_u64) != Some(slide_index as u64)
        || marks.map_or(true, |marks| marks.len() > 5000)
        || point_count.map_or(true, |count| count > 100_000)
        || !marks_valid
        || !coordinate_space_valid
    {
        return Err("Annotation data does not match the requested slide or supported schema.".to_string());
    }
    Ok(())
}

fn valid_annotation_mark(mark: &serde_json::Value) -> bool {
    let Some(object) = mark.as_object() else { return false; };
    let Some(tool) = object.get("tool").and_then(serde_json::Value::as_str) else { return false; };
    let Some(points) = object.get("points").and_then(serde_json::Value::as_array) else { return false; };
    let id = object.get("id").and_then(serde_json::Value::as_str).unwrap_or("");
    let color = object.get("color").and_then(serde_json::Value::as_str).unwrap_or("");
    let width = object.get("width").and_then(serde_json::Value::as_f64).unwrap_or(f64::NAN);
    let known_tool = matches!(tool, "pen" | "pencil" | "highlighter" | "eraser" | "line" | "rectangle" | "ellipse" | "text" | "arc" | "angle" | "sector" | "dimension" | "guide");
    let valid_measurement = object.get("measurement").map_or(true, |measurement| {
        let Some(measurement) = measurement.as_object() else { return false; };
        let unit = measurement.get("unit").and_then(serde_json::Value::as_str).unwrap_or("");
        let compatible_tool = match unit {
            "CSS px" => tool == "line",
            "cm" => matches!(tool, "line" | "ellipse" | "arc" | "dimension"),
            "degrees" => matches!(tool, "arc" | "angle" | "sector"),
            _ => false,
        };
        compatible_tool
            && measurement.len() == 2
            && measurement.keys().all(|key| key == "value" || key == "unit")
            && measurement.get("value").and_then(serde_json::Value::as_f64).map_or(false, |value| value.is_finite() && (0.0..=if unit == "degrees" { 360.0 } else { 10_000.0 }).contains(&value))
    });
    let valid_shape = match tool {
        "arc" | "angle" | "sector" => {
            let Some(geometry) = object.get("geometry").and_then(serde_json::Value::as_object) else { return false; };
            points.len() == 3
                && matches!(geometry.get("direction").and_then(serde_json::Value::as_str), Some("clockwise" | "counterclockwise"))
                && geometry.keys().all(|key| key == "direction" || key == "radius" || key == "degrees")
                && geometry.get("radius").map_or(true, |radius| radius.as_f64().map_or(false, |value| value.is_finite() && (1.0..=5000.0).contains(&value)))
                && geometry.get("degrees").map_or(true, |degrees| degrees.as_f64().map_or(false, |value| value.is_finite() && (0.0..=360.0).contains(&value)))
                && (tool != "angle" || geometry.get("radius").and_then(serde_json::Value::as_f64).is_some())
                && (tool != "sector" || geometry.get("radius").and_then(serde_json::Value::as_f64).is_some() && geometry.get("degrees").and_then(serde_json::Value::as_f64).is_some())
        }
        "line" | "rectangle" | "ellipse" | "dimension" | "guide" => points.len() == 2 && object.get("geometry").is_none(),
        "text" => points.len() == 1 && object.get("geometry").is_none(),
        _ => !points.is_empty() && object.get("geometry").is_none() && tool != "interact",
    };
    known_tool
        && valid_shape
        && valid_measurement
        && (tool != "dimension" || object.get("measurement").and_then(|value| value.get("unit")).and_then(serde_json::Value::as_str) == Some("cm"))
        && !id.is_empty() && id.len() <= 100
        && color.len() == 7 && color.starts_with('#') && color[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
        && width.is_finite() && (1.0..=48.0).contains(&width)
        && (tool != "text" || object.get("text").and_then(serde_json::Value::as_str).map_or(false, |text| text.chars().count() <= 1000))
        && points.iter().all(|point| {
            let Some(point) = point.as_object() else { return false; };
            let coordinate_ok = |key: &str| point.get(key).and_then(serde_json::Value::as_f64).map_or(false, |value| value.is_finite() && (0.0..=1.0).contains(&value));
            coordinate_ok("x") && coordinate_ok("y") && point.get("pressure").and_then(serde_json::Value::as_f64).map_or(false, |value| value.is_finite() && (0.0..=1.0).contains(&value))
        })
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourcePatch {
    pub start: usize,
    pub end: usize,
    pub expected: String,
    pub replacement: String,
}

fn apply_source_patches(source: &str, mut patches: Vec<SourcePatch>) -> Result<String, String> {
    if patches.is_empty() { return Err("There are no supported visual edits to save.".to_string()); }
    patches.sort_by(|left, right| right.start.cmp(&left.start).then(right.end.cmp(&left.end)));
    let mut previous_start = source.len();
    let mut previous_range: Option<(usize, usize)> = None;
    let mut updated = source.to_string();
    for patch in patches {
        if patch.start > patch.end || patch.end > source.len() || patch.end > previous_start {
            return Err("Visual edit source ranges overlap or are out of bounds.".to_string());
        }
        if previous_range == Some((patch.start, patch.end)) {
            return Err("Visual edit source ranges must be unique.".to_string());
        }
        let expected = source.get(patch.start..patch.end).ok_or_else(|| "Visual edit range is not on a UTF-8 boundary.".to_string())?;
        if expected != patch.expected {
            return Err("The source text no longer matches the mapped visual edit.".to_string());
        }
        updated.replace_range(patch.start..patch.end, &patch.replacement);
        previous_start = patch.start;
        previous_range = Some((patch.start, patch.end));
    }
    if updated.len() > 16 * 1024 * 1024 {
        return Err("Saved HTML would exceed the supported size.".to_string());
    }
    Ok(updated)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideFile {
    pub path: String,
    pub title: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewProject {
    pub root_name: String,
    pub entry_url: String,
    pub slides: Vec<SlideFile>,
    pub sources: Vec<SourceFile>,
    pub slide_selector: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFile {
    pub path: String,
}

pub struct PreviewServer {
    pub server: Arc<Server>,
    pub root: PathBuf,
    pub project: PreviewProject,
}

impl PreviewServer {
    pub fn start(selected: PathBuf) -> Result<Self, String> {
        let selected = selected.canonicalize().map_err(|error| format!("Cannot open selected path: {error}"))?;
        let (root, selected_file) = if selected.is_file() {
            if !is_html(&selected) {
                return Err("Select an HTML presentation file or a folder containing HTML files.".to_string());
            }
            let root = selected.parent().ok_or_else(|| "Selected file has no parent folder.".to_string())?.to_path_buf();
            (root, Some(selected))
        } else if selected.is_dir() {
            (selected, None)
        } else {
            return Err("Selected path is not a file or folder.".to_string());
        };

        let mut html_files = if let Some(file) = selected_file {
            vec![file]
        } else {
            discover_html(&root).map_err(|error| format!("Could not scan presentation folder: {error}"))?
        };
        html_files.sort_by_key(|path| path.strip_prefix(&root).unwrap_or(path).to_string_lossy().to_lowercase());
        html_files.sort_by_key(|path| {
            let name = path.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
            if name == "index.html" || name == "index.htm" { 0 } else { 1 }
        });
        if html_files.is_empty() {
            return Err("No .html or .htm files were found in the selected folder.".to_string());
        }
        let settings = PresentationSettings::load(&root)?;

        let slides = html_files.iter().map(|path| {
            let relative = path.strip_prefix(&root).unwrap_or(path);
            SlideFile {
                path: relative.to_string_lossy().replace('\\', "/"),
                title: html_title(path).unwrap_or_else(|| path.file_stem().unwrap_or_default().to_string_lossy().to_string()),
            }
        }).collect::<Vec<_>>();
        let sources = discover_source_files(&root).map_err(|error| format!("Could not scan editable source files: {error}"))?;

        let server = Arc::new(Server::http(("127.0.0.1", 0)).map_err(|error| format!("Could not start local preview server: {error}"))?);
        let address = server.server_addr().to_ip().ok_or_else(|| "Preview server did not bind to a local TCP address.".to_string())?;
        let token = uuid::Uuid::new_v4().simple().to_string();
        let base_url = format!("http://127.0.0.1:{}/{token}/", address.port());
        let entry_url = make_url(&base_url, &slides[0].path)?;

        let server_for_thread = server.clone();
        let root_for_thread = root.clone();
        let token_for_thread = token.clone();
        std::thread::Builder::new()
            .name("classroom-preview-http".to_string())
            .spawn(move || {
                for request in server_for_thread.incoming_requests() {
                    serve_request(request, &root_for_thread, &token_for_thread);
                }
            })
            .map_err(|error| format!("Could not start preview request thread: {error}"))?;

        let root_name = root.file_name().unwrap_or(root.as_os_str()).to_string_lossy().to_string();
        Ok(Self {
            server,
            root,
            project: PreviewProject {
                root_name,
                entry_url,
                slides,
                sources,
                slide_selector: settings.slide_selector.unwrap_or_default(),
            },
        })
    }
}

fn discover_html(root: &Path) -> io::Result<Vec<PathBuf>> {
    let mut result = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(&directory)? {
            let entry = entry?;
            let path = entry.path();
            let metadata = entry.file_type()?;
            if metadata.is_symlink() { continue; }
            if metadata.is_dir() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if !matches!(name.as_str(), ".git" | "node_modules" | "target" | "dist" | ".classroom") {
                    pending.push(path);
                }
            } else if metadata.is_file() && is_html(&path) {
                result.push(path);
            }
        }
    }
    Ok(result)
}

fn discover_source_files(root: &Path) -> io::Result<Vec<SourceFile>> {
    let mut result = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(&directory)? {
            let entry = entry?;
            let path = entry.path();
            let metadata = entry.file_type()?;
            if metadata.is_symlink() { continue; }
            if metadata.is_dir() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if !matches!(name.as_str(), ".git" | "node_modules" | "target" | "dist" | ".classroom") {
                    pending.push(path);
                }
            } else if metadata.is_file() && is_editable_source(&path) {
                if let Ok(relative) = path.strip_prefix(root) {
                    result.push(SourceFile { path: relative.to_string_lossy().replace('\\', "/") });
                }
            }
        }
    }
    result.sort_by_key(|source| source.path.to_lowercase());
    Ok(result)
}

fn is_editable_source(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|extension| extension.to_str()).unwrap_or("").to_ascii_lowercase().as_str(),
        "html" | "htm" | "css" | "js" | "mjs"
    )
}

fn resolve_source_path(root: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let relative = Path::new(relative_path);
    if !is_safe_relative_path(relative) || !is_editable_source(relative) {
        return Err("Source path must be a project-relative HTML, CSS, or JavaScript file.".to_string());
    }
    if relative.components().any(|component| matches!(component, Component::Normal(name) if name.to_string_lossy().eq_ignore_ascii_case(".classroom"))) {
        return Err("Project settings files cannot be edited as source.".to_string());
    }

    let canonical_root = root.canonicalize().map_err(|error| format!("Could not resolve project root: {error}"))?;
    let mut target = canonical_root.clone();
    for component in relative.components() {
        let Component::Normal(name) = component else {
            return Err("Source path must be project-relative.".to_string());
        };
        target.push(name);
        let metadata = fs::symlink_metadata(&target).map_err(|error| format!("Could not access source file: {error}"))?;
        if metadata.file_type().is_symlink() {
            return Err("Symbolic links cannot be edited as source files.".to_string());
        }
    }

    let canonical = target.canonicalize().map_err(|error| format!("Could not resolve source file: {error}"))?;
    if !canonical.starts_with(canonical_root) || !canonical.is_file() {
        return Err("Source file is outside the selected project or is not a regular file.".to_string());
    }
    Ok(canonical)
}

fn recovery_directory(app_data: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(app_data).map_err(|error| format!("Could not prepare application data folder: {error}"))?;
    let app_root = app_data.canonicalize().map_err(|error| format!("Could not resolve application data folder: {error}"))?;
    let recovery_dir = app_root.join("recovery");
    if let Ok(metadata) = fs::symlink_metadata(&recovery_dir) {
        if metadata.file_type().is_symlink() || !metadata.is_dir() { return Err("Recovery folder must be a regular directory.".to_string()); }
    }
    fs::create_dir_all(&recovery_dir).map_err(|error| format!("Could not prepare app recovery storage: {error}"))?;
    let directory = recovery_dir.canonicalize().map_err(|error| format!("Could not resolve app recovery storage: {error}"))?;
    if !directory.starts_with(app_root) { return Err("Recovery folder escapes application data storage.".to_string()); }
    Ok(directory)
}

fn recovery_record_path(app_data: &Path, project_root: &str, relative_path: &str) -> Result<PathBuf, String> {
    let directory = recovery_directory(app_data)?;
    let key = format!("{project_root}\0{relative_path}");
    let mut first = 0xcbf29ce484222325u64;
    let mut second = 0x84222325cbf29ce4u64;
    for byte in key.bytes() {
        first = (first ^ byte as u64).wrapping_mul(0x100000001b3);
        second = (second ^ (byte as u64).rotate_left(1)).wrapping_mul(0x100000001b3);
    }
    let path = directory.join(format!("recovery-{first:016x}-{second:016x}.json"));
    if let Ok(metadata) = fs::symlink_metadata(&path) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err("Recovery storage entry is not a regular file.".to_string());
        }
    }
    Ok(path)
}

fn read_recovery_record(path: &Path) -> Result<RecoveryRecord, String> {
    let metadata = fs::symlink_metadata(path).map_err(|error| format!("Could not inspect recovery data: {error}"))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() || metadata.len() > 32 * 1024 * 1024 {
        return Err("Recovery data is not a supported regular file.".to_string());
    }
    let content = fs::read_to_string(path).map_err(|error| format!("Could not read recovery data: {error}"))?;
    let record: RecoveryRecord = serde_json::from_str(&content).map_err(|error| format!("Recovery data is invalid: {error}"))?;
    if record.version != 1 || record.baseline.len() > 16 * 1024 * 1024 || record.content.len() > 16 * 1024 * 1024 || record.baseline == record.content {
        return Err("Recovery data does not match the supported schema or size limits.".to_string());
    }
    Ok(record)
}

fn write_source_atomically(path: &Path, content: &str) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Source file has no parent directory.".to_string())?;
    let name = path.file_name().ok_or_else(|| "Source file has no file name.".to_string())?.to_string_lossy();
    let temporary = parent.join(format!(".{name}.classroom-{}.tmp", uuid::Uuid::new_v4().simple()));
    let result = (|| {
        let mut file = OpenOptions::new().write(true).create_new(true).open(&temporary)
            .map_err(|error| format!("Could not prepare source save: {error}"))?;
        file.write_all(content.as_bytes()).map_err(|error| format!("Could not write source changes: {error}"))?;
        file.sync_all().map_err(|error| format!("Could not flush source changes: {error}"))?;
        drop(file);
        fs::rename(&temporary, path).map_err(|error| format!("Could not replace source file: {error}"))
    })();
    if result.is_err() { let _ = fs::remove_file(&temporary); }
    result
}

fn validate_source_snapshot(expected: &str, current: &str) -> Result<(), String> {
    if current == expected { Ok(()) }
    else { Err("The source file changed outside the editor. Reload it before saving to avoid overwriting newer work.".to_string()) }
}

fn is_html(path: &Path) -> bool {
    matches!(path.extension().and_then(|extension| extension.to_str()).unwrap_or("").to_ascii_lowercase().as_str(), "html" | "htm")
}

fn html_title(path: &Path) -> Option<String> {
    let contents = fs::read_to_string(path).ok()?;
    let lower = contents.to_lowercase();
    let start = lower.find("<title")?;
    let open_end = lower[start..].find('>')? + start + 1;
    let end = lower[open_end..].find("</title>")? + open_end;
    let title = contents.get(open_end..end)?.split_whitespace().collect::<Vec<_>>().join(" ");
    (!title.is_empty()).then_some(title)
}

fn make_url(base: &str, relative: &str) -> Result<String, String> {
    let mut url = Url::parse(base).map_err(|error| error.to_string())?;
    {
        let mut segments = url.path_segments_mut().map_err(|_| "Preview URL cannot accept a path.".to_string())?;
        segments.pop_if_empty();
        for segment in relative.split('/') {
            segments.push(segment);
        }
    }
    Ok(url.to_string())
}

fn serve_request(request: Request, root: &Path, token: &str) {
    let raw_url = request.url();
    let query = raw_url.split('?').nth(1).unwrap_or("");
    let is_thumbnail = query.split('&').any(|part| part == "classroom-thumbnail=1");
    let is_editor_workspace = query.split('&').any(|part| part == "classroom-editing-preview=1");
    let raw_path = raw_url.split('?').next().unwrap_or("/");
    let prefix = format!("/{token}/");
    if !raw_path.starts_with(&prefix) {
        respond(request, Response::from_string("Not found").with_status_code(StatusCode(404)));
        return;
    }
    let relative_raw = &raw_path[prefix.len()..];
    if relative_raw == "__classroom/bridge.js" {
        let body = include_str!("../resources/bridge.js");
        respond(request, response_with_type(body.as_bytes().to_vec(), "text/javascript; charset=utf-8"));
        return;
    }
    if relative_raw == "__classroom/editor-selection.js" {
        let body = include_str!("../resources/editor-selection.js");
        respond(request, response_with_type(body.as_bytes().to_vec(), "text/javascript; charset=utf-8"));
        return;
    }
    if relative_raw == "__classroom/visual-interaction-geometry.mjs" {
        let body = include_str!("../resources/visual-interaction-geometry.mjs");
        respond(request, response_with_type(body.as_bytes().to_vec(), "text/javascript; charset=utf-8"));
        return;
    }
    if relative_raw == "__classroom/visual-style.mjs" {
        let body = include_str!("../resources/visual-style.mjs");
        respond(request, response_with_type(body.as_bytes().to_vec(), "text/javascript; charset=utf-8"));
        return;
    }
    if relative_raw == "__classroom/editor-loader.js" {
        let body = include_str!("../resources/editor-loader.js");
        respond(request, response_with_type(body.as_bytes().to_vec(), "text/javascript; charset=utf-8"));
        return;
    }

    let decoded = percent_decode_str(relative_raw).decode_utf8_lossy().replace('\\', "/");
    let relative = Path::new(&decoded);
    if !is_safe_relative_path(relative) {
        respond(request, Response::from_string("Invalid path").with_status_code(StatusCode(400)));
        return;
    }
    if relative.components().any(|component| matches!(component, Component::Normal(name) if name.to_string_lossy().eq_ignore_ascii_case(".classroom"))) {
        respond(request, Response::from_string("Not found").with_status_code(StatusCode(404)));
        return;
    }
    let mut target = root.join(relative);
    if target.is_dir() { target.push("index.html"); }
    let canonical = match target.canonicalize() {
        Ok(path) if path.starts_with(root) && path.is_file() => path,
        _ => {
            respond(request, Response::from_string("Not found").with_status_code(StatusCode(404)));
            return;
        }
    };
    let range_header = request.headers().iter()
        .find(|header| header.field.as_str().as_str().eq_ignore_ascii_case("range"))
        .map(|header| header.value.as_str().to_string());
    let mime: MimeGuess = mime_guess::from_path(&canonical);
    let content_type = mime.first_or_octet_stream().to_string();
    if !is_html(&canonical) {
        let file = match fs::File::open(&canonical) {
            Ok(file) => file,
            Err(_) => { respond(request, Response::from_string("Could not read file").with_status_code(StatusCode(500))); return; }
        };
        let length = match usize::try_from(file.metadata().map(|metadata| metadata.len()).unwrap_or(0)) {
            Ok(length) => length,
            Err(_) => { respond(request, Response::from_string("File is too large for this runtime").with_status_code(StatusCode(500))); return; }
        };
        if let Some(range) = range_header {
            let Some((start, end)) = parse_range(&range, length) else {
                let mut response = Response::from_string("Range not satisfiable").with_status_code(StatusCode(416));
                if let Some(header) = Header::from_bytes("Content-Range", format!("bytes */{length}")).ok() { response = response.with_header(header); }
                respond(request, response);
                return;
            };
            let mut ranged_file = file;
            if ranged_file.seek(SeekFrom::Start(start as u64)).is_err() {
                respond(request, Response::from_string("Could not seek file").with_status_code(StatusCode(500)));
                return;
            }
            let byte_count = end - start + 1;
            let mut headers = vec![
                Header::from_bytes("Content-Type", content_type.as_str()).unwrap(),
                Header::from_bytes("Content-Range", format!("bytes {start}-{end}/{length}")).unwrap(),
                Header::from_bytes("Accept-Ranges", "bytes").unwrap(),
            ];
            append_security_headers(&mut headers);
            let response = Response::new(StatusCode(206), headers, ranged_file.take(byte_count as u64), Some(byte_count), None);
            respond(request, response);
            return;
        }
        let mut response = Response::from_file(file).with_header(Header::from_bytes("Content-Type", content_type.as_str()).unwrap());
        response = response.with_header(Header::from_bytes("Accept-Ranges", "bytes").unwrap());
        respond(request, add_security_headers(response));
        return;
    }

    let bytes = match fs::read(&canonical) {
        Ok(bytes) => bytes,
        Err(_) => { respond(request, Response::from_string("Could not read file").with_status_code(StatusCode(500))); return; }
    };
    let bytes = if is_thumbnail {
        inject_thumbnail_style(bytes)
    } else {
        let bytes = inject_bridge(bytes, token);
        if is_editor_workspace { inject_editor_loader(bytes, token) } else { bytes }
    };
    let mut response = response_with_type(bytes, &content_type);
    response = response.with_header(Header::from_bytes("Accept-Ranges", "none").unwrap());
    respond(request, add_security_headers(response));
}

fn inject_bridge(bytes: Vec<u8>, token: &str) -> Vec<u8> {
    let html = match String::from_utf8(bytes) {
        Ok(html) => html,
        Err(error) => return error.into_bytes(),
    };
    let lower = html.to_lowercase();
    let script = format!("<script src=\"/{token}/__classroom/bridge.js\" defer></script>");
    if let Some(position) = lower.rfind("</body>") {
        let mut output = String::with_capacity(html.len() + script.len());
        output.push_str(&html[..position]);
        output.push_str(&script);
        output.push_str(&html[position..]);
        output.into_bytes()
    } else {
        format!("{html}{script}").into_bytes()
    }
}

fn inject_editor_loader(bytes: Vec<u8>, token: &str) -> Vec<u8> {
    let html = match String::from_utf8(bytes) {
        Ok(html) => html,
        Err(error) => return error.into_bytes(),
    };
    let lower = html.to_lowercase();
    let script = format!("<script type=\"module\" src=\"/{token}/__classroom/editor-loader.js\"></script>");
    if let Some(position) = lower.rfind("</body>") {
        let mut output = String::with_capacity(html.len() + script.len());
        output.push_str(&html[..position]);
        output.push_str(&script);
        output.push_str(&html[position..]);
        output.into_bytes()
    } else {
        format!("{html}{script}").into_bytes()
    }
}

fn inject_thumbnail_style(bytes: Vec<u8>) -> Vec<u8> {
    let html = match String::from_utf8(bytes) {
        Ok(html) => html,
        Err(error) => return error.into_bytes(),
    };
    let lower = html.to_lowercase();
    let style = "<style>html,body{overflow:hidden!important}video,audio{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}.reveal .slides>section:not(:first-of-type),[data-slide]:not(:first-of-type),.slide:not(:first-of-type){display:none!important}</style>";
    if let Some(position) = lower.find("</head>") {
        let mut output = String::with_capacity(html.len() + style.len());
        output.push_str(&html[..position]);
        output.push_str(style);
        output.push_str(&html[position..]);
        output.into_bytes()
    } else {
        format!("{html}{style}").into_bytes()
    }
}


fn response_with_type(bytes: Vec<u8>, content_type: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    let mut response = Response::from_data(bytes);
    if let Ok(header) = Header::from_bytes("Content-Type", content_type) { response = response.with_header(header); }
    response
}

fn parse_range(value: &str, length: usize) -> Option<(usize, usize)> {
    if length == 0 { return None; }
    let value = value.strip_prefix("bytes=")?;
    if value.contains(',') { return None; }
    let (start, end) = value.split_once('-')?;
    if start.is_empty() {
        let suffix = end.parse::<usize>().ok()?;
        if suffix == 0 { return None; }
        return Some((length.saturating_sub(suffix), length - 1));
    }
    let start = start.parse::<usize>().ok()?;
    if start >= length { return None; }
    let end = if end.is_empty() { length - 1 } else { end.parse::<usize>().ok()?.min(length - 1) };
    (start <= end).then_some((start, end))
}

fn is_safe_relative_path(path: &Path) -> bool {
    path.components().all(|component| matches!(component, Component::Normal(_)))
}

fn append_security_headers(headers: &mut Vec<Header>) {
    headers.push(Header::from_bytes("X-Content-Type-Options", "nosniff").unwrap());
    headers.push(Header::from_bytes("Referrer-Policy", "strict-origin-when-cross-origin").unwrap());
}

fn add_security_headers<R: Read>(mut response: Response<R>) -> Response<R> {
    response = response.with_header(Header::from_bytes("X-Content-Type-Options", "nosniff").unwrap());
    response.with_header(Header::from_bytes("Referrer-Policy", "strict-origin-when-cross-origin").unwrap())
}

fn respond<R: Read + Send + 'static>(request: Request, response: Response<R>) {
    let _ = request.respond(response);
}

#[cfg(test)]
mod tests {
    use super::{annotation_document_path, apply_source_patches, inject_bridge, is_editable_source, is_safe_relative_path, parse_range, read_annotation_file, recovery_record_path, read_recovery_record, resolve_source_path, validate_annotation_document, validate_source_snapshot, write_source_atomically, RecoveryRecord, SourcePatch};
    use std::fs;
    use std::path::Path;

    #[test]
    fn parses_closed_open_and_suffix_ranges() {
        assert_eq!(parse_range("bytes=1-3", 10), Some((1, 3)));
        assert_eq!(parse_range("bytes=8-", 10), Some((8, 9)));
        assert_eq!(parse_range("bytes=-4", 10), Some((6, 9)));
    }

    #[test]
    fn rejects_invalid_and_unsatisfiable_ranges() {
        assert_eq!(parse_range("bytes=10-", 10), None);
        assert_eq!(parse_range("bytes=4-2", 10), None);
        assert_eq!(parse_range("bytes=0-1,4-5", 10), None);
        assert_eq!(parse_range("bytes=-0", 10), None);
    }

    #[test]
    fn rejects_paths_that_escape_the_project_root() {
        assert!(is_safe_relative_path(Path::new("slides/lesson.html")));
        assert!(!is_safe_relative_path(Path::new("../outside.html")));
        assert!(!is_safe_relative_path(Path::new("slides/../../outside.html")));
        assert!(!is_safe_relative_path(Path::new("/outside.html")));
    }

    #[test]
    fn bridge_injection_preserves_original_slide_markup() {
        let html = b"<html><body><section class=\"slide active\">Slide 1</section><section class=\"slide\">Slide 2</section></body></html>";
        let injected = String::from_utf8(inject_bridge(html.to_vec(), "session-token")).unwrap();

        assert!(injected.contains("<section class=\"slide active\">Slide 1</section>"));
        assert!(injected.contains("<section class=\"slide\">Slide 2</section>"));
        assert!(injected.contains("/session-token/__classroom/bridge.js"));
    }

    #[test]
    fn source_paths_are_limited_to_supported_files_inside_the_project() {
        assert!(is_editable_source(Path::new("lesson.HTML")));
        assert!(is_editable_source(Path::new("assets/deck.mjs")));
        assert!(!is_editable_source(Path::new("assets/video.mp4")));
        assert!(!is_safe_relative_path(Path::new("../outside.html")));
        assert!(!is_safe_relative_path(Path::new("C:/outside.html")));
    }

    #[test]
    fn source_save_replaces_the_file_atomically() {
        let root = std::env::temp_dir().join(format!("classroom-source-test-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&root).unwrap();
        let source = root.join("lesson.html");
        fs::write(&source, "<h1>Original</h1>").unwrap();

        let resolved = resolve_source_path(&root, "lesson.html").unwrap();
        write_source_atomically(&resolved, "<h1>Updated</h1>").unwrap();
        assert_eq!(fs::read_to_string(&source).unwrap(), "<h1>Updated</h1>");

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn source_save_rejects_a_changed_baseline_instead_of_overwriting_it() {
        assert!(validate_source_snapshot("original", "original").is_ok());
        assert!(validate_source_snapshot("original", "changed elsewhere").unwrap_err().contains("changed outside the editor"));
    }

    #[test]
    fn recovery_records_are_project_and_source_specific_and_validated() {
        let root = std::env::temp_dir().join(format!("classroom-recovery-test-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&root).unwrap();
        let first = recovery_record_path(&root, "C:/project-a", "slides/lesson.html").unwrap();
        let same = recovery_record_path(&root, "C:/project-a", "slides/lesson.html").unwrap();
        let other_project = recovery_record_path(&root, "C:/project-b", "slides/lesson.html").unwrap();
        let other_source = recovery_record_path(&root, "C:/project-a", "slides/other.html").unwrap();
        assert_eq!(first, same);
        assert_ne!(first, other_project);
        assert_ne!(first, other_source);
        let record = RecoveryRecord {
            version: 1,
            project_root: "C:/project-a".to_string(),
            relative_path: "slides/lesson.html".to_string(),
            baseline: "<h1>Before</h1>".to_string(),
            content: "<h1>Draft</h1>".to_string(),
            saved_at_ms: 42,
        };
        write_source_atomically(&first, &serde_json::to_string(&record).unwrap()).unwrap();
        let recovered = read_recovery_record(&first).unwrap();
        assert_eq!(recovered.content, "<h1>Draft</h1>");
        assert_eq!(recovered.saved_at_ms, 42);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn annotation_documents_are_slide_specific_and_missing_files_load_empty() {
        let root = std::env::temp_dir().join(format!("classroom-annotation-test-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&root).unwrap();
        let first = annotation_document_path(&root, "01-introduction.html", 0, true).unwrap().unwrap();
        let second = annotation_document_path(&root, "02-interaction.html", 0, true).unwrap().unwrap();
        let internal_first = annotation_document_path(&root, "deck.html", 0, true).unwrap().unwrap();
        let internal_second = annotation_document_path(&root, "deck.html", 1, true).unwrap().unwrap();
        assert_ne!(first, second);
        assert_ne!(internal_first, internal_second);
        assert_eq!(first, annotation_document_path(&root, "01-introduction.html", 0, false).unwrap().unwrap());

        let first_data = serde_json::json!({"version": 1, "slidePath": "01-introduction.html", "slideIndex": 0, "marks": []}).to_string();
        fs::write(&first, &first_data).unwrap();
        assert_eq!(read_annotation_file(&first, "01-introduction.html", 0).unwrap(), Some(first_data.clone()));
        assert_eq!(read_annotation_file(&second, "02-interaction.html", 0).unwrap(), None);

        let corrupt = "{not-json";
        fs::write(&second, corrupt).unwrap();
        assert!(read_annotation_file(&second, "02-interaction.html", 0).is_err());
        assert_eq!(fs::read_to_string(&second).unwrap(), corrupt, "invalid annotation data must not be discarded");

        let second_data = serde_json::json!({"version": 1, "slidePath": "02-interaction.html", "slideIndex": 0, "marks": []}).to_string();
        fs::write(&second, &second_data).unwrap();
        assert_eq!(read_annotation_file(&second, "02-interaction.html", 0).unwrap(), Some(second_data));
        assert_eq!(read_annotation_file(&first, "01-introduction.html", 0).unwrap(), Some(first_data));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn annotation_validation_accepts_legacy_marks_and_bounded_geometry_marks() {
        let legacy = serde_json::json!({
            "version": 1, "slidePath": "deck.html", "slideIndex": 0,
            "marks": [{"id":"old-mark","tool":"pen","color":"#e63746","width":3,"points":[{"x":0.2,"y":0.4,"pressure":0.5}]}]
        }).to_string();
        assert!(validate_annotation_document(&legacy, "deck.html", 0).is_ok());

        let geometry = serde_json::json!({
            "version": 1, "coordinateSpace": "slide", "slidePath": "deck.html", "slideIndex": 0,
            "marks": [
                {"id":"arc","tool":"arc","color":"#17212b","width":3,"geometry":{"direction":"clockwise"},"points":[{"x":0.5,"y":0.5,"pressure":1},{"x":0.7,"y":0.5,"pressure":1},{"x":0.5,"y":0.3,"pressure":1}]},
                {"id":"angle","tool":"angle","color":"#e63746","width":3,"geometry":{"direction":"counterclockwise","radius":42},"points":[{"x":0.5,"y":0.5,"pressure":1},{"x":0.7,"y":0.5,"pressure":1},{"x":0.5,"y":0.3,"pressure":1}]}
            ]
        }).to_string();
        assert!(validate_annotation_document(&geometry, "deck.html", 0).is_ok());

        let invalid = serde_json::json!({
            "version": 1, "slidePath": "deck.html", "slideIndex": 0,
            "marks": [{"id":"bad-arc","tool":"arc","color":"#17212b","width":3,"geometry":{"direction":"sideways"},"points":[{"x":0.5,"y":0.5,"pressure":1},{"x":0.7,"y":0.5,"pressure":1},{"x":0.5,"y":0.3,"pressure":1}]}]
        }).to_string();
        assert!(validate_annotation_document(&invalid, "deck.html", 0).is_err());
    }

    #[test]
    fn annotation_validation_accepts_only_bounded_and_compatible_line_measurements() {
        let line = serde_json::json!({
            "version": 1, "coordinateSpace": "slide", "slidePath": "deck.html", "slideIndex": 0,
            "marks": [{"id":"ruler-line","tool":"line","color":"#17212b","width":3,"measurement":{"value":620.5,"unit":"CSS px"},"points":[{"x":0.1,"y":0.4,"pressure":1},{"x":0.8,"y":0.4,"pressure":1}]}]
        }).to_string();
        assert!(validate_annotation_document(&line, "deck.html", 0).is_ok());
        let virtual_cm = line.replace("620.5,\"unit\":\"CSS px", "15.5125,\"unit\":\"cm");
        assert!(validate_annotation_document(&virtual_cm, "deck.html", 0).is_ok());

        for measurement in [
            serde_json::json!({"value": 10.0, "unit": "degrees"}),
            serde_json::json!({"value": 10_001.0, "unit": "CSS px"}),
            serde_json::json!({"value": 10.0, "unit": "CSS px", "extra": true}),
        ] {
            let invalid = serde_json::json!({
                "version": 1, "coordinateSpace": "slide", "slidePath": "deck.html", "slideIndex": 0,
                "marks": [{"id":"bad-measurement","tool":"line","color":"#17212b","width":3,"measurement":measurement,"points":[{"x":0.1,"y":0.4,"pressure":1},{"x":0.8,"y":0.4,"pressure":1}]}]
            }).to_string();
            assert!(validate_annotation_document(&invalid, "deck.html", 0).is_err());
        }
    }

    #[test]
    fn annotation_validation_accepts_sectors_and_explicit_virtual_measurements() {
        let sector = serde_json::json!({
            "version": 1, "coordinateSpace": "slide", "slidePath": "deck.html", "slideIndex": 0,
            "marks": [{"id":"sector","tool":"sector","color":"#17212b","width":3,"geometry":{"direction":"counterclockwise","radius":160,"degrees":60},"measurement":{"value":60,"unit":"degrees"},"points":[{"x":0.5,"y":0.5,"pressure":1},{"x":0.7,"y":0.5,"pressure":1},{"x":0.6,"y":0.3268,"pressure":1}]},
                {"id":"circle","tool":"ellipse","color":"#17212b","width":3,"measurement":{"value":4,"unit":"cm"},"points":[{"x":0.4,"y":0.4,"pressure":1},{"x":0.6,"y":0.6,"pressure":1}]}]
        }).to_string();
        assert!(validate_annotation_document(&sector, "deck.html", 0).is_ok());

        let invalid = serde_json::json!({
            "version": 1, "coordinateSpace": "slide", "slidePath": "deck.html", "slideIndex": 0,
            "marks": [{"id":"bad-angle","tool":"angle","color":"#17212b","width":3,"geometry":{"direction":"counterclockwise","radius":80},"measurement":{"value":60,"unit":"cm"},"points":[{"x":0.5,"y":0.5,"pressure":1},{"x":0.7,"y":0.5,"pressure":1},{"x":0.6,"y":0.3268,"pressure":1}]}]
        }).to_string();
        assert!(validate_annotation_document(&invalid, "deck.html", 0).is_err());
    }

    #[test]
    fn annotation_validation_accepts_dimensions_and_construction_guides() {
        let document = serde_json::json!({
            "version": 1, "coordinateSpace": "slide", "slidePath": "deck.html", "slideIndex": 0,
            "marks": [
                {"id":"dimension","tool":"dimension","color":"#17212b","width":3,"measurement":{"value":5.0,"unit":"cm"},"points":[{"x":0.2,"y":0.4,"pressure":1},{"x":0.8,"y":0.4,"pressure":1}]},
                {"id":"construction-guide","tool":"guide","color":"#e63746","width":2,"points":[{"x":0.2,"y":0.6,"pressure":1},{"x":0.8,"y":0.3,"pressure":1}]}
            ]
        }).to_string();
        assert!(validate_annotation_document(&document, "deck.html", 0).is_ok());

        let invalid = serde_json::json!({
            "version": 1, "coordinateSpace": "slide", "slidePath": "deck.html", "slideIndex": 0,
            "marks": [{"id":"dimension-no-value","tool":"dimension","color":"#17212b","width":3,"points":[{"x":0.2,"y":0.4,"pressure":1},{"x":0.8,"y":0.4,"pressure":1}]}]
        }).to_string();
        assert!(validate_annotation_document(&invalid, "deck.html", 0).is_err());
    }

    #[test]
    fn applies_minimal_visual_patches_from_high_offsets_without_reformatting() {
        let source = "<h1 style=\"color: red;\">Café</h1>";
        let text_start = source.find("Café").unwrap();
        let style_start = source.find("red").unwrap();
        let updated = apply_source_patches(source, vec![
            SourcePatch { start: text_start, end: text_start + "Café".len(), expected: "Café".to_string(), replacement: "Today &amp; tomorrow".to_string() },
            SourcePatch { start: style_start, end: style_start + 3, expected: "red".to_string(), replacement: "blue".to_string() },
        ]).unwrap();
        assert_eq!(updated, "<h1 style=\"color: blue;\">Today &amp; tomorrow</h1>");
    }

    #[test]
    fn rejects_stale_or_overlapping_visual_source_ranges() {
        let source = "<h1>Original</h1>";
        let stale = SourcePatch { start: 4, end: 12, expected: "Outdated".to_string(), replacement: "New".to_string() };
        assert!(apply_source_patches(source, vec![stale]).is_err());
        let overlapping = vec![
            SourcePatch { start: 4, end: 8, expected: "Orig".to_string(), replacement: "New".to_string() },
            SourcePatch { start: 6, end: 10, expected: "igin".to_string(), replacement: "New".to_string() },
        ];
        assert!(apply_source_patches(source, overlapping).is_err());
    }
}
