//! The Mac menu bar: Tauri's usual menus, plus File (New Service, New Song),
//! Find in Edit, Settings in the app menu and Help, where Mac users look for them
//! and their keys. A choice is sent to the window as an `app-menu` event; the
//! interface does what the same button does (`src/lib/appMenu.ts`). Other
//! platforms keep no menu bar: the keys work there without one.

#[cfg(target_os = "macos")]
use tauri::{
    menu::{AboutMetadata, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder},
    AppHandle, Emitter, Runtime,
};

/// The ids the interface listens for.
#[cfg(target_os = "macos")]
const ITEMS: [&str; 5] = ["new-service", "new-song", "find", "settings", "help"];

#[cfg(target_os = "macos")]
pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let name = app.package_info().name.clone();

    let settings = MenuItemBuilder::with_id("settings", "Settings…")
        .accelerator("Cmd+,")
        .build(app)?;
    let app_menu = SubmenuBuilder::new(app, &name)
        .item(&PredefinedMenuItem::about(app, None, Some(AboutMetadata::default()))?)
        .separator()
        .item(&settings)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    // No key on these two: Cmd+N already makes whatever the page shows
    // (a song in Songs, a service on Home), and says so on its New button.
    let file = SubmenuBuilder::new(app, "File")
        .item(&MenuItemBuilder::with_id("new-service", "New Service").build(app)?)
        .item(&MenuItemBuilder::with_id("new-song", "New Song").build(app)?)
        .separator()
        .close_window()
        .build()?;

    let find = MenuItemBuilder::with_id("find", "Find").accelerator("Cmd+F").build(app)?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&find)
        .build()?;

    let view = SubmenuBuilder::new(app, "View").fullscreen().build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().maximize().build()?;
    let help = SubmenuBuilder::new(app, "Help")
        .item(&MenuItemBuilder::with_id("help", "Church Slides Help").build(app)?)
        .build()?;

    let menu = MenuBuilder::new(app)
        .items(&[&app_menu, &file, &edit, &view, &window, &help])
        .build()?;
    app.set_menu(menu)?;

    app.on_menu_event(|app, event| {
        let id = event.id().as_ref();
        if ITEMS.contains(&id) {
            let _ = app.emit("app-menu", id.to_string());
        }
    });
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn install<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) -> tauri::Result<()> {
    Ok(())
}
