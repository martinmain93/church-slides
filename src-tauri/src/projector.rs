//! The projector window, when ProPresenter shares the projector.
//!
//! Full screen on a Mac gives a window a desktop of its own, and leaving it
//! slides that desktop across the room's screen. So while ProPresenter is
//! running, the audience window is a plain window with no frame instead, one
//! level above ProPresenter's output, and stepping aside makes it see-through:
//! nothing moves, and the page behind it goes on drawing, so it comes back at
//! the slide that's up (docs/done/PROPRESENTER_AND_BAND_CHARTS.md).
//!
//! macOS looked after a full-screen window when a display went away. This one
//! is ours to look after: `watch_displays` hides it when its display is
//! unplugged, so it never lands over the operator's controls, and puts it back
//! when the display returns or changes size.
//!
//! Elsewhere the window is hidden and shown. Not tried on Windows yet.

use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::AUDIENCE_LABEL;

/// A display, as it's found again after a cable comes out.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct Display {
    id: u32,
    name: String,
}

#[derive(Default)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct State {
    /// The display the window covers; none while it's an ordinary window, or
    /// in the system's full screen.
    covering: Option<Display>,
    aside: bool,
    /// It was in the system's full screen on the operator's own display.
    refull: bool,
}

#[derive(Default)]
pub struct Projector(Mutex<State>, tokio::sync::Mutex<()>);

/// Which of `screens` is `wanted`, never the operator's own: a window over
/// everything there would leave no way back to the controls.
#[cfg(any(target_os = "macos", test))]
fn find(wanted: &Display, screens: &[Display], operator: Option<u32>) -> Option<usize> {
    let mut named = screens.iter().enumerate().filter(|(_, s)| s.name == wanted.name);
    let by_name = match (named.next(), named.next()) {
        (Some((i, _)), None) => Some(i),
        _ => None,
    };
    screens
        .iter()
        .position(|s| s.id == wanted.id)
        .or(by_name)
        .filter(|&i| Some(screens[i].id) != operator)
}

/// A new audience window: whatever the last one was doing is over.
pub fn reset(app: &AppHandle) {
    *app.state::<Projector>().0.lock().unwrap() = State::default();
}

pub fn is_covering(app: &AppHandle) -> bool {
    app.state::<Projector>().0.lock().unwrap().covering.is_some()
}

/// With "Displays have separate Spaces" off, one full-screen window on a Mac
/// blacks out every other display, ProPresenter's output with them.
pub async fn may_go_fullscreen(app: &AppHandle) -> bool {
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    #[cfg(target_os = "macos")]
    if crate::propresenter::is_running() {
        return mac::on_main(app, objc2_app_kit::NSScreen::screensHaveSeparateSpaces).await.unwrap_or(false);
    }
    true
}

/// Out of full screen, and only back once the animation has finished.
pub async fn leave_fullscreen(win: &WebviewWindow) -> Result<(), String> {
    if !win.is_fullscreen().unwrap_or(false) {
        return Ok(());
    }
    win.set_fullscreen(false).map_err(|e| e.to_string())?;
    for _ in 0..30 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        if !win.is_fullscreen().unwrap_or(false) {
            break;
        }
    }
    // The exit animation reports done slightly before the window can move.
    tokio::time::sleep(Duration::from_millis(250)).await;
    Ok(())
}

/// What `set_aside` fails with when stepping aside would show the room a bare
/// desktop. The page has the words for it (`useProPresenter`).
#[cfg(target_os = "macos")]
const NOTHING_BEHIND: &str = "propresenter-not-showing";

/// Step aside for ProPresenter, or come back. One at a time, in the order they
/// were asked for: stepping aside can take a second, and a press to come back
/// meanwhile must be what's left standing.
pub async fn set_aside(app: &AppHandle, aside: bool) -> Result<(), String> {
    let projector = app.state::<Projector>();
    let _turn = projector.1.lock().await;
    swap(app, aside).await
}

#[cfg(target_os = "macos")]
async fn swap(app: &AppHandle, aside: bool) -> Result<(), String> {
    let Some(win) = app.get_webview_window(AUDIENCE_LABEL) else { return Ok(()) };
    if !aside {
        let refull = {
            let state = app.state::<Projector>();
            let mut s = state.0.lock().unwrap();
            s.aside = false;
            std::mem::take(&mut s.refull)
        };
        mac::refresh(app).await?;
        if refull {
            win.set_fullscreen(true).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    // None when it's on the operator's own display, with nothing to uncover.
    let projector = projector_at(app);
    let fullscreen = win.is_fullscreen().unwrap_or(false);
    if let (Some(at), false) = (projector, fullscreen) {
        if !crate::propresenter::ensure_output(app, at).await {
            return Err(NOTHING_BEHIND.into());
        }
    }
    app.state::<Projector>().0.lock().unwrap().aside = true;
    if !fullscreen {
        return mac::refresh(app).await;
    }
    // Opened before ProPresenter was: this once, the room sees the full-screen
    // desktop go. From here on it's the plain window. What's behind can't be
    // seen from in here, so that's checked on the way out.
    crate::propresenter::turn_on_output(app).await;
    mac::refresh(app).await?;
    leave_fullscreen(&win).await?;
    if !cover(app, None).await? {
        app.state::<Projector>().0.lock().unwrap().refull = true;
    } else if let Some(at) = projector {
        if !crate::propresenter::ensure_output(app, at).await {
            app.state::<Projector>().0.lock().unwrap().aside = false;
            mac::refresh(app).await?;
            return Err(NOTHING_BEHIND.into());
        }
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
async fn swap(app: &AppHandle, aside: bool) -> Result<(), String> {
    let Some(win) = app.get_webview_window(AUDIENCE_LABEL) else { return Ok(()) };
    if aside {
        return win.hide().map_err(|e| e.to_string());
    }
    win.show().map_err(|e| e.to_string())?;
    // Over ProPresenter's own output, which stays where it was.
    win.set_always_on_top(true).map_err(|e| e.to_string())?;
    // Showing it takes the keyboard with it on Windows.
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
    }
    Ok(())
}

/// Where the audience window's display is, when that's not the operator's own.
#[cfg(target_os = "macos")]
fn projector_at(app: &AppHandle) -> Option<(f64, f64, f64, f64)> {
    let on = |label| app.get_webview_window(label)?.current_monitor().ok().flatten();
    let m = on(AUDIENCE_LABEL)?;
    if on("main").is_some_and(|main| main.position() == m.position()) {
        return None;
    }
    let (at, size) = (m.position().to_logical::<f64>(m.scale_factor()), m.size().to_logical::<f64>(m.scale_factor()));
    Some((at.x, at.y, size.width, size.height))
}

/// Cover a display (the one the window is on, if none is given) with the
/// audience window. False when it can't: the operator's screen, or not a Mac.
#[cfg(target_os = "macos")]
pub async fn cover(app: &AppHandle, on: Option<&tauri::Monitor>) -> Result<bool, String> {
    let at = on.map(|m| m.position().to_logical::<f64>(m.scale_factor())).map(|p| (p.x, p.y));
    let app2 = app.clone();
    let covered = mac::on_main(app, move |mtm| mac::cover(&app2, at, mtm)).await?;
    if covered {
        // Losing its frame happens a moment later, and macOS makes the window
        // shorter as it does.
        for wait in [60, 200] {
            tokio::time::sleep(Duration::from_millis(wait)).await;
            mac::refresh(app).await?;
        }
    }
    Ok(covered)
}

#[cfg(not(target_os = "macos"))]
pub async fn cover(_app: &AppHandle, _on: Option<&tauri::Monitor>) -> Result<bool, String> {
    Ok(false)
}

/// Back to an ordinary window, with a title bar to drag it by.
pub async fn uncover(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let app2 = app.clone();
        mac::on_main(app, move |_| mac::uncover(&app2)).await?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(())
}

/// Follow displays coming, going and changing size, for as long as the app
/// runs. Call it once, on the main thread.
pub fn watch_displays(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    mac::watch_displays(app);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSApplicationDidChangeScreenParametersNotification, NSNormalWindowLevel, NSScreen, NSWindow,
        NSWindowCollectionBehavior,
    };
    use objc2_foundation::{ns_string, NSNotification, NSNotificationCenter, NSNumber, NSRect};

    /// ProPresenter's output is at 1000 (the screen saver's level).
    const ABOVE_PROPRESENTER: isize = 1001;

    /// Run on the main thread, where windows live, and wait for the answer.
    pub async fn on_main<T: Send + 'static>(
        app: &AppHandle,
        f: impl FnOnce(MainThreadMarker) -> T + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let mtm = MainThreadMarker::new().expect("the main thread");
            let _ = tx.send(f(mtm));
        })
        .map_err(|e| e.to_string())?;
        rx.await.map_err(|e| e.to_string())
    }

    fn window(app: &AppHandle, label: &str) -> Option<Retained<NSWindow>> {
        let ptr = app.get_webview_window(label)?.ns_window().ok()?.cast::<NSWindow>();
        // SAFETY: a live NSWindow, used on the main thread (`MainThreadMarker`
        // reaches every caller).
        unsafe { Retained::retain(ptr) }
    }

    fn display(screen: &NSScreen) -> Display {
        let id = screen
            .deviceDescription()
            .objectForKey(ns_string!("NSScreenNumber"))
            .and_then(|n| n.downcast::<NSNumber>().ok())
            .map_or(0, |n| n.unsignedIntValue());
        Display { id, name: screen.localizedName().to_string() }
    }

    fn operator(app: &AppHandle) -> Option<u32> {
        Some(display(&*window(app, "main")?.screen()?).id)
    }

    /// The screen whose top left corner is there, counting down from the top
    /// of the main display as Tauri does (AppKit counts up from its bottom).
    fn screen_at(at: (f64, f64), mtm: MainThreadMarker) -> Option<Retained<NSScreen>> {
        let screens = NSScreen::screens(mtm);
        let height = screens.firstObject()?.frame().size.height;
        screens.iter().find(|s| {
            let f = s.frame();
            let top = height - (f.origin.y + f.size.height);
            (f.origin.x - at.0).abs() < 1.0 && (top - at.1).abs() < 1.0
        })
    }

    pub fn cover(app: &AppHandle, at: Option<(f64, f64)>, mtm: MainThreadMarker) -> bool {
        let Some(win) = window(app, AUDIENCE_LABEL) else { return false };
        let Some(screen) = at.map_or_else(|| win.screen(), |at| screen_at(at, mtm)) else { return false };
        let to = display(&screen);
        if operator(app) == Some(to.id) {
            return false;
        }
        if let Some(w) = app.get_webview_window(AUDIENCE_LABEL) {
            let _ = w.set_decorations(false);
            let _ = w.set_shadow(false);
        }
        win.setLevel(ABOVE_PROPRESENTER);
        win.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
        app.state::<Projector>().0.lock().unwrap().covering = Some(to);
        place(app, mtm);
        // Not `show`, which would take the keyboard, and the clicker with it.
        win.orderFrontRegardless();
        true
    }

    pub fn uncover(app: &AppHandle) {
        app.state::<Projector>().0.lock().unwrap().covering = None;
        let Some(win) = window(app, AUDIENCE_LABEL) else { return };
        win.setLevel(NSNormalWindowLevel);
        win.setCollectionBehavior(NSWindowCollectionBehavior::FullScreenPrimary);
        if let Some(w) = app.get_webview_window(AUDIENCE_LABEL) {
            let _ = w.set_decorations(true);
            let _ = w.set_shadow(true);
            let _ = w.set_size(tauri::LogicalSize::new(1280.0, 720.0));
        }
        let aside = app.state::<Projector>().0.lock().unwrap().aside;
        see_through(&win, aside);
        win.orderFrontRegardless();
    }

    fn see_through(win: &NSWindow, on: bool) {
        win.setAlphaValue(if on { 0.0 } else { 1.0 });
        // Clicks are for what shows.
        win.setIgnoresMouseEvents(on);
    }

    /// Put the window where it belongs, showing or not.
    fn place(app: &AppHandle, mtm: MainThreadMarker) {
        let Some(win) = window(app, AUDIENCE_LABEL) else { return };
        let (covering, aside) = {
            let state = app.state::<Projector>();
            let s = state.0.lock().unwrap();
            (s.covering.clone(), s.aside)
        };
        let Some(wanted) = covering else { return see_through(&win, aside) };
        let screens = NSScreen::screens(mtm);
        let displays: Vec<Display> = screens.iter().map(|s| display(&s)).collect();
        match find(&wanted, &displays, operator(app)) {
            Some(i) => {
                let frame: NSRect = screens.objectAtIndex(i).frame();
                if win.frame() != frame {
                    win.setFrame_display(frame, true);
                }
                see_through(&win, aside);
            }
            None => see_through(&win, true),
        }
    }

    pub async fn refresh(app: &AppHandle) -> Result<(), String> {
        let app2 = app.clone();
        on_main(app, move |mtm| place(&app2, mtm)).await
    }

    pub fn watch_displays(app: &AppHandle) {
        let app = app.clone();
        let changed = RcBlock::new(move |_: NonNull<NSNotification>| {
            let Some(mtm) = MainThreadMarker::new() else { return };
            place(&app, mtm);
            // macOS moves windows itself after a display goes, sometimes
            // after telling us.
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                for wait in [300, 1200] {
                    tokio::time::sleep(Duration::from_millis(wait)).await;
                    let _ = refresh(&app).await;
                }
            });
        });
        // SAFETY: AppKit posts this on the main thread, and the block checks.
        let observer = unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(NSApplicationDidChangeScreenParametersNotification),
                None,
                None,
                &changed,
            )
        };
        // For as long as the app runs.
        std::mem::forget(observer);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(id: u32, name: &str) -> Display {
        Display { id, name: name.into() }
    }

    #[test]
    fn finds_the_display_again() {
        let laptop = d(1, "Built-in");
        let epson = d(2, "EPSON");
        assert_eq!(find(&epson, &[laptop.clone(), epson.clone()], Some(1)), Some(1));
        // Back on another port, with a new number.
        assert_eq!(find(&epson, &[laptop.clone(), d(7, "EPSON")], Some(1)), Some(1));
        // Two the same: no telling which.
        assert_eq!(find(&epson, &[laptop, d(7, "EPSON"), d(8, "EPSON")], Some(1)), None);
    }

    #[test]
    fn never_covers_the_operator() {
        let laptop = d(1, "Built-in");
        let epson = d(2, "EPSON");
        // Unplugged: only the laptop is left.
        assert_eq!(find(&epson, &[laptop.clone()], Some(1)), None);
        // Mirrored: the one screen left is the projector, with the controls on it.
        assert_eq!(find(&epson, &[epson.clone()], Some(2)), None);
        // Unplugged with a band's screen on a third display: not over that.
        assert_eq!(find(&epson, &[laptop, d(3, "DELL")], Some(1)), None);
    }
}
