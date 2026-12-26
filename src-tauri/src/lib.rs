mod preview;

use preview::{PreviewProject, PreviewState, PreviewServer, RecoveryDraft, SourcePatch};
use std::path::PathBuf;
use tauri::{Manager, State};

fn require_workspace_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("This command is available only to the trusted workspace window.".to_string())
    }
}

#[tauri::command]
fn start_preview(window: tauri::WebviewWindow, selected_path: String, state: State<'_, PreviewState>) -> Result<PreviewProject, String> {
    require_workspace_window(&window)?;
    let selected = PathBuf::from(selected_path);
    let project = PreviewServer::start(selected).map_err(|error| error.to_string())?;
    state.replace(project.server.clone(), project.root.clone(), project.project.clone());
    Ok(project.project)
}

#[tauri::command]
fn get_active_preview(window: tauri::WebviewWindow, state: State<'_, PreviewState>) -> Result<PreviewProject, String> {
    require_workspace_window(&window)?;
    state.active_project()
}

#[tauri::command]
fn save_slide_selector(window: tauri::WebviewWindow, selector: String, state: State<'_, PreviewState>) -> Result<(), String> {
    require_workspace_window(&window)?;
    state.save_selector(selector)
}

#[tauri::command]
fn read_source_file(window: tauri::WebviewWindow, relative_path: String, state: State<'_, PreviewState>) -> Result<String, String> {
    require_workspace_window(&window)?;
    state.read_source(&relative_path)
}

#[tauri::command]
fn save_source_file(window: tauri::WebviewWindow, relative_path: String, expected_content: String, content: String, state: State<'_, PreviewState>) -> Result<(), String> {
    require_workspace_window(&window)?;
    state.save_source(&relative_path, &expected_content, &content)
}

#[tauri::command]
fn save_recovery_draft(window: tauri::WebviewWindow, app: tauri::AppHandle, relative_path: String, baseline: String, content: String, state: State<'_, PreviewState>) -> Result<RecoveryDraft, String> {
    require_workspace_window(&window)?;
    let directory = app.path().app_data_dir().map_err(|error| format!("Could not resolve application data folder: {error}"))?;
    state.save_recovery_draft(&directory, &relative_path, &baseline, &content)
}

#[tauri::command]
fn list_recovery_drafts(window: tauri::WebviewWindow, app: tauri::AppHandle, state: State<'_, PreviewState>) -> Result<Vec<RecoveryDraft>, String> {
    require_workspace_window(&window)?;
    let directory = app.path().app_data_dir().map_err(|error| format!("Could not resolve application data folder: {error}"))?;
    state.list_recovery_drafts(&directory)
}

#[tauri::command]
fn clear_recovery_draft(window: tauri::WebviewWindow, app: tauri::AppHandle, relative_path: String, state: State<'_, PreviewState>) -> Result<(), String> {
    require_workspace_window(&window)?;
    let directory = app.path().app_data_dir().map_err(|error| format!("Could not resolve application data folder: {error}"))?;
    state.delete_recovery_draft(&directory, &relative_path)
}

#[tauri::command]
fn read_annotation_document(
    window: tauri::WebviewWindow,
    relative_path: String,
    slide_index: usize,
    state: State<'_, PreviewState>,
) -> Result<Option<String>, String> {
    require_workspace_window(&window)?;
    state.read_annotation_document(&relative_path, slide_index)
}

#[tauri::command]
fn save_annotation_document(
    window: tauri::WebviewWindow,
    relative_path: String,
    slide_index: usize,
    content: String,
    state: State<'_, PreviewState>,
) -> Result<(), String> {
    require_workspace_window(&window)?;
    state.save_annotation_document(&relative_path, slide_index, &content)
}

#[tauri::command]
fn apply_visual_source_patches(
    window: tauri::WebviewWindow,
    relative_path: String,
    expected_content: String,
    patches: Vec<SourcePatch>,
    state: State<'_, PreviewState>,
) -> Result<String, String> {
    require_workspace_window(&window)?;
    state.apply_visual_source_patches(&relative_path, &expected_content, patches)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(PreviewState::default())
        .invoke_handler(tauri::generate_handler![start_preview, get_active_preview, save_slide_selector, read_source_file, save_source_file, save_recovery_draft, list_recovery_drafts, clear_recovery_draft, read_annotation_document, save_annotation_document, apply_visual_source_patches])
        .run(tauri::generate_context!())
        .expect("error while running Classroom Presenter");
}
