#!/usr/bin/env python3
"""provides a native progress window for the GDAL camera viewshed runner"""

from __future__ import annotations

import html
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time

try:
    from qgis.PyQt.QtCore import QObject, QPoint, QProcess, QRectF, QSettings, Qt, QTimer, QUrl, pyqtSignal
    from qgis.PyQt.QtGui import QColor, QDesktopServices, QPainter, QPalette, QPen
    from qgis.PyQt.QtWidgets import (
        QApplication,
        QCheckBox,
        QComboBox,
        QDoubleSpinBox,
        QFileDialog,
        QFormLayout,
        QGroupBox,
        QHBoxLayout,
        QLabel,
        QLineEdit,
        QMainWindow,
        QMessageBox,
        QPlainTextEdit,
        QProgressBar,
        QPushButton,
        QSpinBox,
        QScrollArea,
        QTabWidget,
        QToolTip,
        QVBoxLayout,
        QWidget,
    )
except ImportError:
    from PyQt6.QtCore import QObject, QPoint, QProcess, QRectF, QSettings, Qt, QTimer, QUrl, pyqtSignal
    from PyQt6.QtGui import QColor, QDesktopServices, QPainter, QPalette, QPen
    from PyQt6.QtWidgets import (
        QApplication,
        QCheckBox,
        QComboBox,
        QDoubleSpinBox,
        QFileDialog,
        QFormLayout,
        QGroupBox,
        QHBoxLayout,
        QLabel,
        QLineEdit,
        QMainWindow,
        QMessageBox,
        QPlainTextEdit,
        QProgressBar,
        QPushButton,
        QSpinBox,
        QScrollArea,
        QTabWidget,
        QToolTip,
        QVBoxLayout,
        QWidget,
    )

from camera_providers import PROVIDER_LABELS, output_dir, sites_path
from qgis_runtime import default_jobs, default_qgis_root, find_tippecanoe, physical_memory_bytes, qgis_runtime
import run_errors
import setup_checks
import update_steps


def qt_enum(owner, scope: str, member: str):
    """reads scoped Qt 6 enums with a Qt 5 fallback"""

    scoped = getattr(owner, scope, None)
    return getattr(scoped, member) if scoped else getattr(owner, member)


PROCESS_MERGED_CHANNELS = qt_enum(QProcess, "ProcessChannelMode", "MergedChannels")
PROCESS_NOT_RUNNING = qt_enum(QProcess, "ProcessState", "NotRunning")
PROCESS_NORMAL_EXIT = qt_enum(QProcess, "ExitStatus", "NormalExit")
MESSAGE_YES = qt_enum(QMessageBox, "StandardButton", "Yes")
PROCESS_FAILED_TO_START = qt_enum(QProcess, "ProcessError", "FailedToStart")
MESSAGE_CANCEL = qt_enum(QMessageBox, "StandardButton", "Cancel")
MESSAGE_ACCEPT_ROLE = qt_enum(QMessageBox, "ButtonRole", "AcceptRole")


PROJECT_ROOT = Path(__file__).resolve().parents[1]
RUNNER = PROJECT_ROOT / "scripts/gdal-camera-viewsheds.py"
QGIS_PROJECT_BUILDER = PROJECT_ROOT / "scripts/build-qgis-viewshed-project.py"
RELEASE_BUILDER = PROJECT_ROOT / "scripts/build-data-release.py"
DEM_FETCHER = PROJECT_ROOT / "scripts/fetch-dems.py"
CHECKS_RUNNER = PROJECT_ROOT / "scripts/run-checks.py"
SITE_DATA_BUILDER = PROJECT_ROOT / "scripts/csv-to-geojson.py"
# the installation sheet the ALERTWest and Pano AI site files are built from
SITE_SHEET = PROJECT_ROOT / "data/source/Site Installation Dates(Site, Coordinates, & Elevation).csv"
# providers whose sites come from the sheet, in the map's order
SHEET_PROVIDERS = ("alertwest", "pano")
# names listed in the sheet preview before the rest are counted
SHEET_NAMES_SHOWN = 6
RELEASE_OUTPUT = PROJECT_ROOT / "outputs/data_release"
# every run's log is saved here, so a failed run can be sent to someone
LOG_DIR = PROJECT_ROOT / "outputs/logs"
READY_TEXT = "Ready to start; choose inputs & check settings before starting a run!"
RELEASE_READY_TEXT = "Ready to build the release from the published viewsheds"
METRICS_READY_TEXT = "Ready to rebuild the coverage metrics from the published viewsheds"
METRICS_OUTPUTS = (
    "data/source/divisions (metrics written into each division file)",
    "data/live/map-divisions and data/live/camera-coverage.json",
)
RELEASES_URL = "https://github.com/InfoGraphicsUO/OWDCIC-coverage/releases"
DEFAULT_QGIS_ROOT = default_qgis_root()
DEFAULT_CLIP_BOUNDARY = PROJECT_ROOT / "data/source/pacific-northwest-land-mask.geojson"
DEFAULT_JOBS = default_jobs()
DEFAULT_DEMS = PROJECT_ROOT / "data/source/dems"
PROGRESS_PREFIX = "@@PROGRESS@@"
# the provider choice that runs every provider in turn, finishing the shared steps once
ALL_PROVIDERS = "all"
# OWDCIC_DEV=1 shows developer-only options: the fixed test cameras and the map shape tuning
DEV = os.environ.get("OWDCIC_DEV") == "1"
# tasks shorter than this finish while the person is still watching, so they get no alert
NOTIFY_AFTER_SECONDS = 60
APP_TITLE = "Camera viewsheds"


def jobs_help() -> str:
    """explains where the parallel cameras default comes from on this computer"""

    memory = physical_memory_bytes()
    computer = f"{round(memory / 2**30)} GB of memory and " if memory else ""
    return (
        "How many cameras to process at once. More can finish sooner, but each needs roughly "
        f"1.5 GB of memory, counting room for spikes. The default of {DEFAULT_JOBS} is set from this computer's "
        f"{computer}{os.cpu_count() or 1} processors."
    )


def saved_settings() -> QSettings:
    """settings kept between sessions, in an ini file on every platform"""

    return QSettings(
        qt_enum(QSettings, "Format", "IniFormat"), qt_enum(QSettings, "Scope", "UserScope"),
        "InfoGraphicsUO", "OWDCIC GDAL Viewsheds",
    )


# the runner's finishing steps in plain words; steps that share words are listed once,
# and the combined exact file is left out as it only feeds the review map
FINISHING_WORDS = {
    "web_polygons": "update the {provider} map files",
    "web_coverage": "update the {provider} map files",
    "mbtiles": "update the {provider} map files",
    "combined_coverage": "rebuild the combined coverage",
    "site_data": "publish the site data",
    "coverage_metrics": "rebuild the coverage metrics",
    "map_divisions": "rebuild the coverage metrics",
}


def plural(count: int, word: str) -> str:
    return f"{count} {word}{'' if count == 1 else 's'}"


def word_list(items: list[str]) -> str:
    return ", ".join(items[:-1]) + f" and {items[-1]}" if len(items) > 1 else "".join(items)


def run_summary(
    plan: dict, provider: str, overwrite: bool, shapefiles: str | None,
    lead: str = "This run will", sheet: bool = True,
) -> str:
    """says in plain words what a viewshed run will build, from the runner's --plan counts

    An All providers run gives each provider its own lead, and mentions the sheet once.
    """

    cameras = f"{provider} camera"

    if plan["random"]:
        built = f"build {plural(plan['selected'], 'random ' + cameras)}"
    elif overwrite:
        built = f"rebuild all {plural(plan['selected'], cameras)} from the start"
    else:
        parts = []

        if plan["new"]:
            parts.append(f"build {plural(plan['new'], 'new ' + cameras)}")

        if plan["outdated"]:
            parts.append(f"rebuild {plan['outdated']} made with other settings")

        built = " and ".join(parts) or f"build no new {cameras}s"

        if plan["reusable"]:
            built += f" ({plan['reusable']} already done)"

    if shapefiles:
        kind = "exact" if shapefiles == "exact" else "smoothed"
        built += f", then save {kind} shapefiles for {plural(plan['selected'], 'camera')}"

    steps = list(dict.fromkeys(
        FINISHING_WORDS[stage].format(provider=provider)
        for stage in plan["finishing"] if stage in FINISHING_WORDS
    ))
    text = f"{lead} {built}"
    text += f", then {word_list(steps)}." if steps else "."

    if plan["missing_height"]:
        text += f" {plural(plan['missing_height'], 'camera')} without a height will be skipped."

    if plan["refresh_site_data"] and sheet:
        text += " Any sites newly added to the installation sheet are built too."

    return text


def name_list(names: list[str]) -> str:
    """lists the first few names, counting the rest"""
    shown = names[:SHEET_NAMES_SHOWN]
    rest = len(names) - len(shown)
    return word_list(shown + ([f"{rest} more"] if rest else []))


def feet(value: float | None) -> str:
    return "no height" if value is None else f"{value:g} ft"


def sheet_summary(changes: dict) -> tuple[str, bool]:
    """says in plain words how a new installation sheet changes the map's cameras, from the
    sheet builder's --preview, and whether it changes anything at all"""
    paragraphs = []
    changed = False

    for provider, change in changes.items():
        label = PROVIDER_LABELS.get(provider, provider)
        parts = []

        if change["added"]:
            parts.append(f"{len(change['added'])} new ({name_list(change['added'])})")

        if change["moved"]:
            moved = [f"{site['name']} by {site['meters']:,} m" for site in change["moved"]]
            parts.append(f"{len(moved)} moved ({name_list(moved)})")

        if change["height"]:
            heights = [f"{site['name']} from {feet(site['before'])} to {feet(site['after'])}" for site in change["height"]]
            parts.append(f"{plural(len(heights), 'new height')} ({name_list(heights)})")

        if change["removed"]:
            parts.append(f"{len(change['removed'])} removed ({name_list(change['removed'])})")

        changed = changed or bool(parts)
        paragraphs.append(f"{label}: {word_list(parts)}." if parts else f"{label}: no changes, {plural(change['sites'], 'camera')}.")

    ready = [name for change in changes.values() for name in change["ready"]]
    blocked = [site for change in changes.values() for site in change["blocked"]]

    if ready:
        paragraphs.append(f"A Live site run will then build {plural(len(ready), 'viewshed')}: {name_list(ready)}.")
    else:
        paragraphs.append("Every camera with a height already has a published viewshed.")

    if blocked:
        reasons = [f"{site['name']} ({site['reason'][0].lower() + site['reason'][1:]})" for site in blocked]
        paragraphs.append(f"{plural(len(blocked), 'camera')} can't be built yet: {name_list(reasons)}.")

    return "\n\n".join(paragraphs), changed


def provider_output(provider: str, test: bool) -> Path:
    """the output folder is the dataset, so each provider, and its test runs, get their own"""
    folder = output_dir(provider)
    return folder.with_name(f"{folder.name}_test") if test else folder


PROVIDER_OUTPUTS = {
    provider_output(provider, test): test for provider in PROVIDER_LABELS for test in (False, True)
}

# each preset starts from the launch values and changes only these settings
PRESETS = (
    ("test", "Test run",
        "Builds up to 3 random cameras per provider into separate test folders without "
        "publishing anything. Choose one provider on the Inputs and outputs tab to check its "
        "cameras with Open review map in QGIS.",
        {"mode": "sample", "products": None, "combined": False,
         "publish_sites": False, "publish_metrics": False}),
    ("live", "Live site",
        "Builds every camera that is missing a viewshed, then rebuilds the provider's and the "
        "combined tilesets, publishes the site data, and reruns the coverage metrics so the "
        "outputs are ready to upload."
        # tippecanoe builds the map tiles and has no Windows build
        + (" Live site runs need a Mac, since the tool that builds the map tiles has no Windows version."
           if sys.platform == "win32" else ""),
        {"mode": "production", "products": None, "combined": True,
         "publish_sites": True, "publish_metrics": True}),
    ("gis", "GIS analysis",
        "Writes an exact 10 m shapefile for every camera, ready for ArcGIS or QGIS analysis. "
        "Nothing is published to the map.",
        {"mode": "production", "products": "exact", "combined": False,
         "publish_sites": False, "publish_metrics": False}),
    # these two read only published data, so they set no run settings
    ("metrics", "Coverage metrics",
        "Builds no viewsheds and only reruns the coverage metrics on every provider's "
        "published coverage, then the map's division copies. Use it after adding or changing "
        "divisions or land data. A changed land layer recomputes every division, which can "
        "take about an hour.",
        None),
    ("release", "Data release",
        "Packages the viewsheds already published to the map into Oregon, Washington, and "
        "combined shapefile downloads, then uploads them as the latest GitHub release that the "
        "README links to. No viewsheds are rebuilt, so publish a Live site run first. Uploading "
        "needs the GitHub CLI signed in (gh auth login).",
        None),
)
CUSTOM_DESCRIPTION = "Settings have been changed from the presets; check every tab before starting."

# keep the native controls, with dark gray surfaces and yellow accents
WINDOW_STYLE = """
QMainWindow, QScrollArea, QWidget#settingsPage { background: #191d21; color: #edf0f2; }
QWidget { font-size: 13px; }
QLabel { color: #edf0f2; }
QLabel#title { font-size: 24px; font-weight: 600; }
QLabel#elapsed { color: #abb5be; }
QGroupBox { font-weight: 600; border: 1px solid #454e57; border-radius: 5px;
    margin-top: 12px; padding: 16px 12px 12px; background: #242a30; color: #edf0f2; }
QGroupBox::title { subcontrol-origin: margin; left: 12px; padding: 0 5px; }
QLineEdit, QComboBox, QAbstractSpinBox, QPlainTextEdit {
    background: #242a30; color: #edf0f2; border: 1px solid #626e79;
    border-radius: 3px; padding: 6px; selection-background-color: #ffe16a;
    selection-color: #191d21; }
QLineEdit:focus, QComboBox:focus, QAbstractSpinBox:focus, QPlainTextEdit:focus {
    border: 1px solid #ffda44; }
QSpinBox::up-button, QDoubleSpinBox::up-button {
    subcontrol-origin: border; subcontrol-position: top right; width: 20px; height: 16px; }
QSpinBox::down-button, QDoubleSpinBox::down-button {
    subcontrol-origin: border; subcontrol-position: bottom right; width: 20px; height: 16px; }
QSpinBox::up-arrow, QDoubleSpinBox::up-arrow,
QSpinBox::down-arrow, QDoubleSpinBox::down-arrow { width: 8px; height: 8px; }
QPushButton { background: #242a30; color: #edf0f2; border: 1px solid #626e79;
    border-radius: 4px; padding: 8px 14px; }
QPushButton:hover { background: #343d45; border-color: #a3aeb8; }
QPushButton:focus { border: 2px solid #ffda44; padding: 7px 13px; }
QPushButton#startButton { background: #ffda44; color: #191d21; border-color: #b79a27; font-weight: 600; }
QPushButton#startButton:hover { background: #ffe576; }
QPushButton:disabled, QPushButton#startButton:disabled { background: #282e34;
    color: #89949e; border-color: #454e57; }
QPushButton#helpButton { padding: 0; border-radius: 10px; color: #b8c1c9; }
QPushButton#helpButton:hover, QPushButton#helpButton:focus {
    padding: 0; color: #ffda44; border: 1px solid #ffda44; }
QToolTip { background: #343d45; color: #edf0f2; border: 1px solid #626e79; padding: 8px; }
QCheckBox { color: #edf0f2; spacing: 8px; padding: 3px 0; }
QTabWidget::pane { border: 1px solid #454e57; }
QTabBar::tab { background: #242a30; color: #b8c1c9; padding: 10px 20px;
    border-bottom: 3px solid transparent; }
QTabBar::tab:selected { background: #242a30; color: #edf0f2; border-bottom-color: #e3b900; }
QTabBar::tab:hover { background: #343d45; }
QProgressBar { background: #343d45; color: #edf0f2; border: none;
    border-radius: 3px; min-height: 20px; text-align: center; }
QProgressBar::chunk { background: #806700; border-radius: 3px; }
QPlainTextEdit { font-family: Consolas, monospace; font-size: 12px; }
"""


def apply_dark_theme(app: QApplication) -> None:
    """covers native controls and popups that are not painted by the window stylesheet"""

    app.setStyle("Fusion")
    palette = QPalette()

    for role, color in {
        "Window": "#191d21", "WindowText": "#edf0f2",
        "Base": "#242a30", "AlternateBase": "#303840",
        "Text": "#edf0f2", "Button": "#242a30", "ButtonText": "#edf0f2",
        "ToolTipBase": "#343d45", "ToolTipText": "#edf0f2",
        "Highlight": "#ffda44", "HighlightedText": "#191d21",
        "Light": "#626e79", "Mid": "#454e57", "Dark": "#14171a",
        "PlaceholderText": "#abb5be",
    }.items():
        palette.setColor(qt_enum(QPalette, "ColorRole", role), QColor(color))

    for role in ("WindowText", "Text", "ButtonText"):
        palette.setColor(
            qt_enum(QPalette, "ColorGroup", "Disabled"),
            qt_enum(QPalette, "ColorRole", role), QColor("#89949e"),
        )

    app.setPalette(palette)


def control_value(widget: QWidget):
    if isinstance(widget, QLineEdit):
        return widget.text()

    if isinstance(widget, QComboBox):
        return widget.currentData()

    if isinstance(widget, QCheckBox):
        return widget.isChecked()

    return widget.value()


def set_control_value(widget: QWidget, value) -> None:
    if isinstance(widget, QLineEdit):
        widget.setText(value)
    elif isinstance(widget, QComboBox):
        # findData cannot look up None, which marks the full run
        index = next(i for i in range(widget.count()) if widget.itemData(i) == value)
        widget.setCurrentIndex(index)
    elif isinstance(widget, QCheckBox):
        widget.setChecked(value)
    else:
        widget.setValue(value)


def control_changed(widget: QWidget):
    if isinstance(widget, QComboBox):
        return widget.currentIndexChanged

    if isinstance(widget, QCheckBox):
        return widget.toggled

    return widget.valueChanged


def reset_button(section: str, widgets: list[QWidget]) -> QPushButton:
    """captures the initial values so reset stays in sync with the defaults shown at launch"""

    restore = [(widget, control_value(widget)) for widget in widgets]

    def reset() -> None:
        for widget, value in restore:
            set_control_value(widget, value)

    button = QPushButton("Reset to defaults")
    button.setAccessibleName(f"Reset {section} to defaults")
    button.setToolTip(f"Restore only {section.lower()} to the values used at launch.")
    button.clicked.connect(reset)

    return button



class Spinner(QWidget):
    """draws a small loading arc that turns on the GUI's own timer"""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setFixedSize(18, 18)
        self.angle = 0
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.advance)

    def start(self) -> None:
        self.show()
        self.timer.start(40)

    def stop(self) -> None:
        self.timer.stop()
        self.hide()

    def advance(self) -> None:
        self.angle = (self.angle - 20) % 360
        self.update()

    def paintEvent(self, _event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(qt_enum(QPainter, "RenderHint", "Antialiasing"))
        pen = QPen(QColor("#ffda44"), 2.5)
        pen.setCapStyle(qt_enum(Qt, "PenCapStyle", "RoundCap"))
        painter.setPen(pen)
        painter.drawArc(QRectF(2, 2, 14, 14), self.angle * 16, 270 * 16)


class KeepAwake:
    """stops the computer from going to sleep while a task runs; the display may still sleep"""

    def __init__(self, parent: QWidget) -> None:
        self.parent = parent
        self.caffeinate = None
        self.windows_awake = False

    @staticmethod
    def supported() -> bool:
        return sys.platform in ("darwin", "win32")

    def start(self) -> None:
        if sys.platform == "darwin" and self.caffeinate is None:
            # -w ends caffeinate with this window, even if the GUI crashes
            self.caffeinate = QProcess(self.parent)
            self.caffeinate.start("caffeinate", ["-i", "-w", str(os.getpid())])
        elif sys.platform == "win32" and not self.windows_awake:
            import ctypes

            # ES_CONTINUOUS | ES_SYSTEM_REQUIRED, held until cleared or the GUI exits
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)
            self.windows_awake = True

    def stop(self) -> None:
        if self.caffeinate is not None:
            self.caffeinate.kill()
            self.caffeinate.waitForFinished(1000)
            self.caffeinate = None

        if self.windows_awake:
            import ctypes

            ctypes.windll.kernel32.SetThreadExecutionState(0x80000000)
            self.windows_awake = False


def notify(window: QWidget, message: str) -> None:
    """gets the person's attention when a long task ends while they are away"""

    QApplication.alert(window)
    QApplication.beep()

    if sys.platform == "darwin":
        quoted = message.replace("\\", "\\\\").replace('"', '\\"')
        QProcess.startDetached(
            "osascript", ["-e", f'display notification "{quoted}" with title "{APP_TITLE}"']
        )


class SetupChecker(QObject):
    """runs the setup checks on a background thread, since gh and git can take seconds to answer"""

    checked = pyqtSignal(object)

    def start(self, qgis_root: Path, dem_dir: Path, radius_miles: float) -> None:
        # a daemon thread cannot hold the window open after it closes
        threading.Thread(target=self.run, args=(qgis_root, dem_dir, radius_miles), daemon=True).start()

    def run(self, qgis_root: Path, dem_dir: Path, radius_miles: float) -> None:
        try:
            checks = setup_checks.run_checks(qgis_root, dem_dir, radius_miles)
        except Exception as error:  # noqa: BLE001 - an unreadable file should not leave the tab checking forever
            checks = [setup_checks.Check("Setup checks", "warning", f"could not finish: {error}")]

        # the signal is queued, so the rows are built on the UI thread
        self.checked.emit(checks)


def open_terminal(command: list[str]) -> bool:
    """runs a command in a terminal window, so the user sees its prompts and progress"""

    if sys.platform == "darwin":
        script = Path(tempfile.mkdtemp()) / "owdcic-setup.command"
        script.write_text(
            f"#!/bin/sh\n{shlex.join(command)}\necho\n"
            "echo 'Finished. Close this window and press Check again in the viewshed window.'\n",
            encoding="utf-8",
        )
        script.chmod(0o755)
        started = QProcess.startDetached("open", ["-a", "Terminal", str(script)])
    elif sys.platform == "win32":
        started = QProcess.startDetached("cmd", ["/c", "start", "cmd", "/k", subprocess.list2cmdline(command)])
    else:
        return False

    # PyQt6 returns the process id alongside the result
    return started[0] if isinstance(started, tuple) else started


# fixes the Setup tab can run for a check, keyed by the check's action
FIX_BUTTONS = {
    "download_dems": ("Download missing DEMs",
        "Downloads the USGS terrain tiles missing from the terrain files folder, about 380 MB each. "
        "Finished tiles are kept if you cancel."),
    "gh_login": ("Sign in to GitHub",
        "Opens a terminal window running gh auth login. Follow its steps, then press Check again."),
    "install_tippecanoe": ("Install tippecanoe",
        "Opens a Terminal window running brew install tippecanoe. When it finishes, press Check again."),
}


class HelpButton(QPushButton):
    """shows the same short explanation on hover, keyboard focus, or click"""

    def __init__(self, title: str, explanation: str) -> None:
        super().__init__("?")
        self.setObjectName("helpButton")
        self.setFixedSize(20, 20)
        self.setFocusPolicy(qt_enum(Qt, "FocusPolicy", "StrongFocus"))
        self.setAccessibleName(f"Help for {title}")
        self.setAccessibleDescription(explanation)
        self.explanation = f"<qt>{explanation}</qt>"
        self.setToolTip(self.explanation)
        self.clicked.connect(self.show_help)

    def show_help(self) -> None:
        QToolTip.showText(self.mapToGlobal(QPoint(0, self.height() + 4)), self.explanation, self)

    def enterEvent(self, event) -> None:  # noqa: N802
        super().enterEvent(event)
        self.show_help()

    def focusInEvent(self, event) -> None:  # noqa: N802
        super().focusInEvent(event)
        self.show_help()

    def focusOutEvent(self, event) -> None:  # noqa: N802
        super().focusOutEvent(event)
        QToolTip.hideText()


def with_help(label: str | QCheckBox, control: QWidget, explanation: str) -> QWidget:
    """keeps help beside its label without changing the setting or its reset behavior"""

    row = QWidget()
    layout = QHBoxLayout(row)
    layout.setContentsMargins(0, 0, 0, 0)
    layout.setSpacing(6)

    if isinstance(label, str):
        title = label
        widget = QLabel(label)
        widget.setBuddy(control)
    else:
        title = label.text()
        widget = label

    control.setToolTip(explanation)
    control.setAccessibleDescription(explanation)
    layout.addWidget(widget)
    layout.addWidget(HelpButton(title, explanation))
    layout.addStretch(1)

    return row


class PathRow(QWidget):
    """line edit with a file or directory chooser"""

    def __init__(self, value: Path, directory: bool) -> None:
        super().__init__()
        self.directory = directory
        self.edit = QLineEdit(str(value))
        button = QPushButton("Browse…")
        button.clicked.connect(self.choose)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.addWidget(self.edit, 1)
        layout.addWidget(button)

    def choose(self) -> None:
        if self.directory:
            selected = QFileDialog.getExistingDirectory(self, "Choose folder", self.edit.text())
        else:
            selected, _ = QFileDialog.getOpenFileName(
                self, "Choose sites GeoJSON", self.edit.text(), "GeoJSON (*.geojson *.json)"
            )

        if selected:
            self.edit.setText(selected)

    def path(self) -> Path:
        return Path(self.edit.text()).expanduser()


class ViewshedWindow(QMainWindow):
    """runs the command-line engine and translates events into GUI progress"""

    def __init__(self) -> None:
        super().__init__()
        self.qgis_runtime = qgis_runtime(DEFAULT_QGIS_ROOT)
        self.setWindowTitle("OWDCIC GDAL Camera Viewsheds")
        self.resize(920, 880)
        self.setMinimumSize(720, 640)
        self.setStyleSheet(WINDOW_STYLE)
        self.process = QProcess(self)
        self.process.setProcessChannelMode(PROCESS_MERGED_CHANNELS)
        self.process.readyReadStandardOutput.connect(self.read_output)
        self.process.finished.connect(self.run_finished)
        # a dry run of the runner counts the cameras for the summary shown before starting
        self.planner = QProcess(self)
        self.planner.setProcessChannelMode(PROCESS_MERGED_CHANNELS)
        self.planner.readyReadStandardOutput.connect(self.read_plan)
        self.planner.finished.connect(self.plan_finished)
        self.output_buffer = ""
        self.started = 0.0
        # wall-clock start, to tell which tilesets a run rebuilt
        self.started_at = 0.0
        # the status a publishing run finished with, kept while its checks run
        self.run_status = ""
        self.sites_published = False
        self.keep_awake = KeepAwake(self)
        self.qgis_builder = None
        # the last setup checks, or None while they run
        self.setup_results = None
        self.setup_running = False
        self.setup_rerun = False
        self.setup_checker = SetupChecker(self)
        self.setup_checker.checked.connect(self.show_setup)
        self.log_file = None
        self.log_path = None
        # the providers still to run in an All providers run, as (provider, arguments)
        self.queue: list[tuple[str, list[str]]] = []
        self.queue_provider: str | None = None
        self.queue_index = 0
        self.queue_total = 0

        self.elapsed_timer = QTimer(self)
        self.elapsed_timer.timeout.connect(self.update_elapsed)

        central = QWidget()
        root = QVBoxLayout(central)
        root.setContentsMargins(24, 20, 24, 20)
        root.setSpacing(12)
        title = QLabel("Camera viewshed generation")
        title.setObjectName("title")
        root.addWidget(title)
        root.addWidget(self.build_presets())

        # scroll only the settings, so progress and the run controls stay within reach
        self.settings = QTabWidget()
        setup = QWidget()
        setup_layout = QVBoxLayout(setup)
        setup_layout.addWidget(self.build_sheet())
        setup_layout.addWidget(self.build_inputs())
        setup_layout.addStretch(1)
        options = QWidget()
        options_layout = QVBoxLayout(options)
        options_layout.addWidget(self.build_options())
        options_layout.addWidget(self.files_group)
        options_layout.addStretch(1)
        tabs = [("Setup", self.build_setup()), ("Inputs and outputs", setup), ("Run settings", options)]

        if DEV:
            tabs.append(("Advanced options", self.advanced))

        for label, page in tabs:
            page.setObjectName("settingsPage")
            scroll = QScrollArea()
            scroll.setWidgetResizable(True)
            scroll.setFrameShape(qt_enum(QScrollArea, "Shape", "NoFrame"))
            scroll.setWidget(page)
            self.settings.addTab(scroll, label)

        root.addWidget(self.settings, 3)
        # the release and metrics read only published data, so they show what they use instead
        self.release_panel = self.build_release_panel()
        self.release_panel.hide()
        root.addWidget(self.release_panel, 3)
        self.metrics_panel = self.build_metrics_panel()
        self.metrics_panel.hide()
        root.addWidget(self.metrics_panel, 3)
        root.addWidget(self.build_progress())

        log_header = QHBoxLayout()
        log_header.addWidget(QLabel("Run log"))
        log_header.addStretch(1)
        self.copy_log_button = QPushButton("Copy log")
        self.copy_log_button.setToolTip("Copies the whole run log, to paste into a message.")
        self.copy_log_button.clicked.connect(lambda: QApplication.clipboard().setText(self.log.toPlainText()))
        self.open_log_button = QPushButton("Open log file")
        self.open_log_button.setToolTip(f"Every run's log is saved in {LOG_DIR}.")
        self.open_log_button.clicked.connect(
            lambda: QDesktopServices.openUrl(QUrl.fromLocalFile(str(self.log_path)))
        )

        for button in (self.copy_log_button, self.open_log_button):
            button.setEnabled(False)
            log_header.addWidget(button)

        root.addLayout(log_header)
        self.log = QPlainTextEdit()
        self.log.setReadOnly(True)
        self.log.setMinimumHeight(90)
        self.log.setPlaceholderText("Start a run to see processing details and any warnings here.")
        root.addWidget(self.log, 1)
        root.addLayout(self.build_buttons())
        self.setCentralWidget(central)
        self.output.edit.textChanged.connect(lambda: self.set_idle(self.process.state() == PROCESS_NOT_RUNNING))
        self.sync_finishing_options()
        self.track_preset_controls()
        # after the reset buttons capture the defaults, so reset still restores them
        self.restore_inputs()
        self.task = "run"
        self.set_idle(True)
        self.refresh_setup(open_on_problems=True)

    def build_setup(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        group = QGroupBox("Setup checks")
        group_layout = QVBoxLayout(group)
        self.setup_rows = QFormLayout()
        self.setup_rows.setSpacing(10)
        self.setup_rows.setFieldGrowthPolicy(qt_enum(QFormLayout, "FieldGrowthPolicy", "AllNonFixedFieldsGrow"))
        group_layout.addLayout(self.setup_rows)
        buttons = QHBoxLayout()
        self.check_again_button = QPushButton("Check again")
        self.check_again_button.clicked.connect(lambda: self.refresh_setup())
        buttons.addWidget(self.check_again_button)
        buttons.addStretch(1)
        group_layout.addLayout(buttons)
        layout.addWidget(group)
        layout.addStretch(1)

        return page

    def refresh_setup(self, open_on_problems: bool = False) -> None:
        """lists what this machine is missing, so a run does not fail partway through"""
        if self.setup_running:
            # run them again once these finish, since a fix may have landed meanwhile
            self.setup_rerun = True
            return

        self.setup_running = True
        self.setup_results = None
        self.open_on_problems = open_on_problems
        self.clear_setup_rows()
        checking = QWidget()
        layout = QHBoxLayout(checking)
        layout.setContentsMargins(0, 0, 0, 0)
        spinner = Spinner()
        spinner.start()
        layout.addWidget(spinner)
        layout.addWidget(QLabel("Checking this computer's tools and data…"), 1)
        self.setup_rows.addRow(checking)
        self.settings.setTabText(0, "Setup (checking…)")
        self.check_again_button.setEnabled(False)
        self.setup_checker.start(self.qgis_runtime.root, self.dems.path(), self.radius.value())

    def clear_setup_rows(self) -> None:
        while self.setup_rows.rowCount():
            self.setup_rows.removeRow(0)

    def show_setup(self, checks: list) -> None:
        self.clear_setup_rows()
        self.setup_running = False
        self.setup_results = checks
        self.check_again_button.setEnabled(True)
        marks = {"ok": "✓", "warning": "!", "problem": "✕"}

        for check in checks:
            text = f"{marks[check.status]}  {html.escape(check.detail)}"

            if check.fix:
                text += f"<br><span style='color:#abb5be'>{html.escape(check.fix)}</span>"

            value = QLabel(f"<qt>{text}</qt>")
            value.setWordWrap(True)
            value.setTextInteractionFlags(qt_enum(Qt, "TextInteractionFlag", "TextSelectableByMouse"))
            self.setup_rows.addRow(QLabel(check.name), self.with_fix(value, check.action))

        problems = sum(check.status == "problem" for check in checks)
        warnings = sum(check.status == "warning" for check in checks)
        counts = [f"{count} {word}{'' if count == 1 else 's'}"
                  for count, word in ((problems, "problem"), (warnings, "warning")) if count]
        self.settings.setTabText(0, f"Setup ({', '.join(counts)})" if counts else "Setup")
        # a ready machine opens on its inputs instead, unless the user already moved on
        if self.open_on_problems:
            if problems:
                self.settings.setCurrentIndex(0)
            elif self.settings.currentIndex() == 0:
                self.settings.setCurrentIndex(1)

        if self.setup_rerun:
            self.setup_rerun = False
            self.refresh_setup()

    def with_fix(self, value: QLabel, action: str) -> QWidget:
        """puts the button for a fix the GUI can run under the check that needs it"""
        if action not in FIX_BUTTONS:
            return value

        label, explanation = FIX_BUTTONS[action]
        button = QPushButton(label)
        button.setToolTip(explanation)
        button.clicked.connect(lambda: self.run_fix(action))
        row = QWidget()
        layout = QVBoxLayout(row)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.addWidget(value)
        buttons = QHBoxLayout()
        buttons.addWidget(button)
        buttons.addStretch(1)
        layout.addLayout(buttons)

        return row

    def run_fix(self, action: str) -> None:
        if action == "download_dems":
            self.start_dem_download()
            return

        command = {
            "gh_login": lambda: [setup_checks.find_gh() or "gh", "auth", "login"],
            "install_tippecanoe": lambda: [setup_checks.find_brew() or "brew", "install", "tippecanoe"],
        }[action]()

        if open_terminal(command):
            self.status.setText("Finish the steps in the terminal window, then press Check again in the Setup tab.")
        else:
            QMessageBox.information(
                self, "Open a terminal",
                f"Run this in a terminal, then press Check again:\n\n{shlex.join(command)}",
            )

    def run_needs(self) -> set[str]:
        """what the chosen run uses, in the terms of setup_checks.Check.blocks"""
        if self.standalone == "release":
            return {"release", "upload"} if self.release_upload.isChecked() else {"release"}

        if self.standalone == "metrics":
            return {"metrics"}

        full_run = self.products.currentData() is None
        packaging = full_run and (self.publish_sites.isChecked() or self.combined.isChecked())

        return {"viewsheds", "tilesets"} if packaging else {"viewsheds"}

    def setup_blocks_run(self) -> bool:
        """points at the Setup tab instead of starting a run that would fail"""
        blocking = setup_checks.blockers(self.setup_results or [], self.run_needs())

        if not blocking:
            return False

        names = " and ".join(check.name for check in blocking)

        if not self.standalone:
            self.settings.setCurrentIndex(0)
            self.status.setText(f"Fix {names} in the Setup tab before starting this run.")
            return True

        # the release and metrics hide the Setup tab, so say what to fix here
        QMessageBox.warning(
            self, "Cannot start",
            "\n\n".join(f"{check.name}: {check.detail}. {check.fix}".rstrip() for check in blocking)
            + "\n\nChoose the Test run type to see the Setup tab and its fix buttons.",
        )
        return True

    def build_presets(self) -> QGroupBox:
        group = QGroupBox("Preset")
        form = QFormLayout(group)
        form.setSpacing(10)
        form.setFieldGrowthPolicy(qt_enum(QFormLayout, "FieldGrowthPolicy", "AllNonFixedFieldsGrow"))
        self.preset = QComboBox()

        for key, label, _description, _values in PRESETS:
            self.preset.addItem(label, key)

        self.preset.addItem("Custom", None)
        self.preset.setAccessibleName("Preset")
        self.preset.activated.connect(self.apply_preset)
        self.preset_description = QLabel(PRESETS[0][2])
        self.preset_description.setWordWrap(True)
        self.preset_description.setObjectName("elapsed")
        form.addRow(with_help("Run type", self.preset,
            "Fills in the settings on every tab for a common kind of run. Changing a setting "
            "afterwards switches this to Custom."), self.preset)
        form.addRow("", self.preset_description)
        self.release_upload = QCheckBox("Upload to GitHub as the latest release")
        self.release_upload.setChecked(True)
        self.release_upload_row = with_help(self.release_upload, self.release_upload,
            "Creates a dated release on the repository's releases page with the three zips, "
            "and makes it the latest, so the README's download links serve it. Uncheck to "
            "only build the zips in outputs/data_release for a look first.")
        form.addRow(self.release_upload_row)
        self.release_upload_row.hide()
        # "release" or "metrics" while one of the runs without settings is chosen
        self.standalone = None

        return group

    def track_preset_controls(self) -> None:
        """remembers the launch values that every preset starts from"""

        self.preset_controls = {
            name: getattr(self, name)
            for name in (
                "mode", "products", "combined", "publish_sites", "publish_metrics",
                "radius", "cell_size", "jobs", "web_resolution", "simplify",
                "smooth_iterations", "patch_cells", "web_majority", "web_clip",
                "exact", "keep_dems", "overwrite",
            )
        }
        self.launch_values = {
            name: control_value(widget) for name, widget in self.preset_controls.items()
        }
        self.applying_preset = False

        for widget in self.preset_controls.values():
            control_changed(widget).connect(self.sync_preset)

        self.sync_preset()

    def preset_values(self, values: dict) -> dict:
        return {**self.launch_values, **values}

    def build_release_panel(self) -> QGroupBox:
        group = QGroupBox("Release contents")
        form = QFormLayout(group)
        form.setSpacing(10)
        self.release_sources = QLabel()
        self.release_sources.setWordWrap(True)
        destination = QLabel(
            f"{RELEASE_OUTPUT}\n{RELEASES_URL} (when uploading)"
        )
        destination.setWordWrap(True)

        for label in (self.release_sources, destination):
            label.setTextInteractionFlags(qt_enum(Qt, "TextInteractionFlag", "TextSelectableByMouse"))

        form.addRow(with_help("Published viewsheds", self.release_sources,
            "The viewsheds listed in each provider's manifest in the data folder, which are the "
            "ones the map shows. Publish a Live site run to change them."), self.release_sources)
        form.addRow(QLabel("Downloads"), QLabel("Oregon, Washington, and Oregon and Washington shapefile zips"))
        form.addRow(QLabel("Saved to"), destination)

        return group

    def build_metrics_panel(self) -> QGroupBox:
        group = QGroupBox("Metrics inputs")
        form = QFormLayout(group)
        form.setSpacing(10)
        self.metrics_sources = QLabel()
        self.metrics_sources.setWordWrap(True)
        destination = QLabel("\n".join(METRICS_OUTPUTS))
        destination.setWordWrap(True)

        for label in (self.metrics_sources, destination):
            label.setTextInteractionFlags(qt_enum(Qt, "TextInteractionFlag", "TextSelectableByMouse"))

        form.addRow(with_help("Published viewsheds", self.metrics_sources,
            "The metrics measure each provider's saved coverage and stop if it does not match "
            "the viewsheds in that provider's published manifest, so they always describe what "
            "the map shows."), self.metrics_sources)
        form.addRow(QLabel("Saved to"), destination)

        return group

    def refresh_published_sources(self) -> None:
        lines = []

        for provider, label in PROVIDER_LABELS.items():
            path = PROJECT_ROOT / f"data/live/{provider}-viewshed-manifest.json"

            try:
                manifest = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                lines.append(f"{label}: no published manifest")
                continue

            complete = sum(entry.get("status") == "complete" for entry in manifest.get("viewsheds", []))
            lines.append(f"{label}: {complete} viewsheds, published {manifest.get('generated_utc', '')[:10]}")

        self.release_sources.setText("\n".join(lines))
        self.metrics_sources.setText("\n".join(lines))

    def set_standalone(self, key: str | None) -> None:
        """the release and metrics ignore every input and run setting, so their tabs give way
        to a summary"""
        self.standalone = key

        if key:
            self.refresh_published_sources()

        # swap the ready message only before a run, so a finished run's result stays up
        ready = {"release": RELEASE_READY_TEXT, "metrics": METRICS_READY_TEXT}
        if self.status.text() in (READY_TEXT, *ready.values()):
            self.status.setText(ready.get(key, READY_TEXT))

        self.settings.setVisible(not key)
        self.release_panel.setVisible(key == "release")
        self.release_upload_row.setVisible(key == "release")
        self.metrics_panel.setVisible(key == "metrics")
        self.start_button.setText(
            {"release": "Build data release", "metrics": "Rebuild metrics"}.get(key, "Start run")
        )
        self.set_idle(self.process.state() == PROCESS_NOT_RUNNING)

    def apply_preset(self) -> None:
        key = self.preset.currentData()
        preset = next((preset for preset in PRESETS if preset[0] == key), None)
        standalone = preset is not None and preset[3] is None
        self.set_standalone(key if standalone else None)

        if standalone:
            self.preset_description.setText(preset[2])
            return

        if preset is None:
            self.preset_description.setText(CUSTOM_DESCRIPTION)
            return

        self.applying_preset = True

        for name, value in self.preset_values(preset[3]).items():
            set_control_value(self.preset_controls[name], value)

        self.applying_preset = False

        # test runs write to the provider's test folder, unless a folder was chosen by hand
        if self.all_providers():
            self.test_outputs = key == "test"
        elif self.output.path() in PROVIDER_OUTPUTS:
            self.output.edit.setText(str(provider_output(self.provider.currentData(), key == "test")))

        self.sync_preset()

    def sync_preset(self) -> None:
        """shows the preset the settings match, or Custom once any of them has changed"""

        if self.applying_preset or self.standalone:
            return

        current = {name: control_value(widget) for name, widget in self.preset_controls.items()}
        match = next(
            (
                preset
                for preset in PRESETS
                if preset[3] is not None and self.preset_values(preset[3]) == current
            ),
            None,
        )
        self.preset.setCurrentIndex(self.preset.findData(match[0]) if match else len(PRESETS))
        self.preset_description.setText(match[2] if match else CUSTOM_DESCRIPTION)

    def build_sheet(self) -> QGroupBox:
        group = QGroupBox("Camera list")
        form = QFormLayout(group)
        form.setSpacing(10)
        form.setFieldGrowthPolicy(qt_enum(QFormLayout, "FieldGrowthPolicy", "AllNonFixedFieldsGrow"))
        self.sheet_counts = QLabel()
        self.import_sheet_button = QPushButton("Import new sheet…")
        self.import_sheet_button.clicked.connect(self.choose_sheet)
        row = QWidget()
        layout = QHBoxLayout(row)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.addWidget(self.sheet_counts, 1)
        layout.addWidget(self.import_sheet_button)
        form.addRow(with_help("Installation sheet", row,
            "The site installation sheet lists the ALERTWest and Pano AI cameras. Download it "
            "as a CSV and import it here to see which cameras it adds, moves or removes before "
            "anything changes. A Live site run then builds the new cameras' viewsheds. "
            "EnviroVision cameras come from ODF's camera list instead."), row)
        # previews a chosen sheet without writing anything
        self.sheet_preview = QProcess(self)
        self.sheet_preview.setProcessChannelMode(PROCESS_MERGED_CHANNELS)
        self.sheet_preview.finished.connect(self.sheet_previewed)
        self.show_sheet_counts()

        return group

    def show_sheet_counts(self) -> None:
        counts = []

        for provider in SHEET_PROVIDERS:
            try:
                features = json.loads(sites_path(provider).read_text(encoding="utf-8"))["features"]
            except (OSError, ValueError, KeyError):
                continue

            counts.append(f"{len(features)} {PROVIDER_LABELS[provider]}")

        self.sheet_counts.setText(f"{word_list(counts)} cameras on the map" if counts else "No site files yet")

    def choose_sheet(self) -> None:
        start = saved_settings().value("sheet_folder") or str(Path.home() / "Downloads")
        selected, _ = QFileDialog.getOpenFileName(
            self, "Choose the downloaded installation sheet", start, "CSV (*.csv)"
        )

        if not selected:
            return

        saved_settings().setValue("sheet_folder", str(Path(selected).parent))
        self.sheet_path = Path(selected)
        self.import_sheet_button.setEnabled(False)
        self.import_sheet_button.setText("Checking sheet…")
        self.sheet_preview.start(sys.executable, [str(SITE_DATA_BUILDER), str(self.sheet_path), "--preview"])

        if not self.sheet_preview.waitForStarted(5000):
            self.sheet_previewed(1, None)

    def sheet_previewed(self, exit_code: int, _status: QProcess.ExitStatus) -> None:
        self.import_sheet_button.setEnabled(True)
        self.import_sheet_button.setText("Import new sheet…")
        lines = bytes(self.sheet_preview.readAll()).decode("utf-8", errors="replace").strip().splitlines()

        try:
            changes = json.loads(lines[-1]) if exit_code == 0 and lines else None
        except json.JSONDecodeError:
            changes = None

        if changes is None:
            problem = next((line for line in reversed(lines) if line.startswith("ERROR:")), "")
            QMessageBox.warning(self, "Cannot import this sheet",
                problem.removeprefix("ERROR:").strip() or self.sheet_preview.errorString())
            return

        summary, changed = sheet_summary(changes)

        if not changed:
            QMessageBox.information(self, "Nothing to import",
                "This sheet lists the same cameras as the one the map uses now.\n\n" + summary)
            return

        box = QMessageBox(self)
        box.setWindowTitle("Import this sheet?")
        box.setText(f"Compared with the sheet the map uses now:\n\n{summary}")
        accept = box.addButton("Import", MESSAGE_ACCEPT_ROLE)
        box.addButton(MESSAGE_CANCEL)
        box.setDefaultButton(accept)
        box.exec()

        if box.clickedButton() is accept:
            self.import_sheet(sum(len(change["ready"]) for change in changes.values()))

    def import_sheet(self, ready: int) -> None:
        """replaces the project's sheet and rebuilds the site files, so the next run's summary
        counts the new cameras; the old sheet comes back if the rebuild fails"""
        backup = SITE_SHEET.with_suffix(".csv.previous")

        try:
            if SITE_SHEET.exists():
                shutil.copyfile(SITE_SHEET, backup)

            # choosing the project's own sheet just rebuilds from it
            if not (SITE_SHEET.exists() and self.sheet_path.samefile(SITE_SHEET)):
                shutil.copyfile(self.sheet_path, SITE_SHEET)

            result = subprocess.run(
                [sys.executable, str(SITE_DATA_BUILDER)],
                capture_output=True, text=True, errors="replace", timeout=120,
            )
        except (OSError, subprocess.SubprocessError) as error:
            result = subprocess.CompletedProcess([], 1, "", str(error))

        if result.returncode:
            if backup.exists():
                shutil.copyfile(backup, SITE_SHEET)
                subprocess.run([sys.executable, str(SITE_DATA_BUILDER)], capture_output=True, timeout=120)

            lines = (result.stdout + result.stderr).strip().splitlines()
            QMessageBox.warning(self, "Cannot import this sheet",
                "The site files could not be rebuilt, so the previous sheet was kept.\n\n"
                + (lines[-1] if lines else ""))
        else:
            self.show_sheet_counts()
            self.status.setText(
                f"Sheet imported — choose Live site to build {plural(ready, 'new viewshed')}" if ready
                else "Sheet imported — no new viewsheds to build"
            )

        backup.unlink(missing_ok=True)

    def build_inputs(self) -> QGroupBox:
        group = QGroupBox("Inputs and outputs")
        form = QFormLayout(group)
        form.setSpacing(10)
        form.setFieldGrowthPolicy(qt_enum(QFormLayout, "FieldGrowthPolicy", "AllNonFixedFieldsGrow"))
        self.provider = QComboBox()

        for provider, label in PROVIDER_LABELS.items():
            self.provider.addItem(label, provider)

        self.provider.addItem("All providers", ALL_PROVIDERS)
        # whether the output folders are the test ones, kept while All providers hides the paths
        self.test_outputs = True
        self.paths_hidden = False
        self.sites = PathRow(sites_path("alertwest"), False)
        self.dems = PathRow(DEFAULT_DEMS, True)
        # the window opens on the test run preset
        self.output = PathRow(provider_output("alertwest", True), True)
        self.provider.currentIndexChanged.connect(self.choose_provider)
        # every provider is updated by default; picking one narrows the run to it
        self.provider.setCurrentIndex(self.provider.findData(ALL_PROVIDERS))
        form.addRow(with_help("Camera provider", self.provider,
            "Whose cameras to process. Picks that provider's sites file and output folder, which "
            "holds every viewshed already made for it. All providers runs each provider in turn "
            "with its own files and folder, then rebuilds the combined coverage and the metrics "
            "once at the end."), self.provider)
        form.addRow(with_help("Camera sites", self.sites,
            "The file listing the camera locations to process (a .geojson file)."), self.sites)
        form.addRow(with_help("Terrain files folder", self.dems,
            "The folder holding the terrain elevation files (DEMs). These describe the hills and valleys used to calculate what each camera can see."), self.dems)
        form.addRow(with_help("Output folder", self.output,
            "Where the viewsheds are saved. Each provider keeps its own folder, and a run "
            "stops if the folder holds another provider's viewsheds."), self.output)
        # the provider comes first so restoring it does not overwrite the restored paths
        form.addRow(reset_button("Inputs and outputs", [
            self.provider, self.sites.edit, self.dems.edit, self.output.edit,
        ]))

        return group

    def restore_inputs(self) -> None:
        """brings back the provider and any paths chosen by hand in an earlier session"""

        saved = saved_settings()
        index = self.provider.findData(saved.value("provider"))
        if index >= 0:
            self.provider.setCurrentIndex(index)

        # a path that has since moved or been deleted keeps the default
        for row, key, exists in (
            (self.sites, "sites", Path.is_file),
            (self.dems, "dems", Path.is_dir),
            (self.output, "output", Path.is_dir),
        ):
            value = saved.value(key)
            if value and exists(Path(value).expanduser()):
                row.edit.setText(value)

    def remember_inputs(self) -> None:
        """saves the provider, and only the paths the provider and presets do not fill in"""

        provider = self.provider.currentData()
        chosen = {
            "sites": self.sites.path() != sites_path(provider),
            "dems": self.dems.path() != DEFAULT_DEMS,
            "output": self.output.path() not in PROVIDER_OUTPUTS,
        }
        saved = saved_settings()
        saved.setValue("provider", provider)

        for key, row in (("sites", self.sites), ("dems", self.dems), ("output", self.output)):
            if chosen[key]:
                saved.setValue(key, row.edit.text())
            else:
                saved.remove(key)

    def all_providers(self) -> bool:
        return self.provider.currentData() == ALL_PROVIDERS

    def choose_provider(self) -> None:
        provider = self.provider.currentData()
        # keep a test run in a test folder; All providers leaves the path empty, so it
        # remembers which kind of folder it was choosing
        if not self.paths_hidden:
            self.test_outputs = PROVIDER_OUTPUTS.get(self.output.path(), self.preset.currentData() == "test")

        test = self.test_outputs
        every = provider == ALL_PROVIDERS
        self.paths_hidden = every

        # each provider in the queue uses its own sites file and output folder
        for row, default in ((self.sites, "Each provider's own camera sites file"),
                             (self.output, "Each provider's own output folder")):
            row.setEnabled(not every)
            row.edit.setPlaceholderText(default if every else "")

        self.sites.edit.setText("" if every else str(sites_path(provider)))
        self.output.edit.setText("" if every else str(provider_output(provider, test)))

    def build_options(self) -> QGroupBox:
        group = QGroupBox("Run settings")
        form = QFormLayout(group)
        form.setSpacing(10)
        form.setFieldGrowthPolicy(qt_enum(QFormLayout, "FieldGrowthPolicy", "AllNonFixedFieldsGrow"))
        self.mode = QComboBox()

        if DEV:
            self.mode.addItem("1 camera (Portland)", "pilot")
            self.mode.addItem("3 cameras", "validation")

        self.mode.addItem("3 random cameras", "sample")
        self.mode.addItem("All cameras", "production")
        self.mode.setCurrentIndex(self.mode.findData("sample"))

        self.products = QComboBox()
        self.products.addItem("Map coverage", None)
        self.products.addItem("Shapefiles for GIS, exact edges", "exact")
        self.products.addItem("Shapefiles for GIS, smoothed edges", "web")

        self.combined = QCheckBox("Also rebuild the combined coverage of every provider")
        self.publish_sites = QCheckBox("Publish the new viewsheds and camera sites to the map")
        # off by default: a test run does not need it
        self.publish_metrics = QCheckBox("Rebuild coverage metrics for the results panel")
        # shapefiles-only runs make no coverage to combine or publish
        self.products.currentIndexChanged.connect(self.sync_finishing_options)
        self.publish_sites.toggled.connect(self.sync_finishing_options)

        self.radius = QDoubleSpinBox()
        self.radius.setRange(0.1, 100.0)
        self.radius.setValue(12.0)
        self.radius.setSuffix(" miles")

        self.cell_size = QDoubleSpinBox()
        self.cell_size.setRange(1.0, 1000.0)
        self.cell_size.setValue(10.0)
        self.cell_size.setSuffix(" m")

        self.web_resolution = QDoubleSpinBox()
        self.web_resolution.setRange(10.0, 1000.0)
        self.web_resolution.setValue(50.0)
        self.web_resolution.setSuffix(" m")

        self.simplify = QDoubleSpinBox()
        self.simplify.setRange(0.0, 1000.0)
        self.simplify.setValue(25.0)
        self.simplify.setSuffix(" m")

        self.smooth_iterations = QSpinBox()
        self.smooth_iterations.setRange(0, 3)
        self.smooth_iterations.setValue(3)

        self.web_majority = QCheckBox("Remove specks and small holes from map shapes")
        self.web_majority.setChecked(True)

        self.web_clip = QCheckBox("Trim map shapes at the Pacific Northwest coastline")
        self.web_clip.setChecked(True)

        self.patch_cells = QSpinBox()
        self.patch_cells.setRange(0, 10000)
        self.patch_cells.setValue(0)

        self.jobs = QSpinBox()
        self.jobs.setRange(1, max(1, os.cpu_count() or 1))
        self.jobs.setValue(DEFAULT_JOBS)

        self.exact = QCheckBox("Also save exact 10 m shapes")
        self.exact.setChecked(True)
        self.keep_dems = QCheckBox("Keep each camera's temporary terrain files")
        self.overwrite = QCheckBox("Rebuild completed cameras instead of resuming")

        form.addRow(with_help("Camera set", self.mode,
            "Choose a small test run or process every camera in the selected sites file. Random cameras are picked from the selected sites file each run."), self.mode)
        form.addRow(with_help("Outputs", self.products,
            "Map coverage makes the coverage and map files the website shows. Shapefiles for GIS instead saves a separate file for each camera to open in ArcGIS or QGIS, with either the exact 10 m edges or the smoother edges the map shows."), self.products)
        form.addRow(with_help(self.combined, self.combined,
            "When the run finishes, also merges this provider's new coverage with the other providers' saved coverage into the map's combined coverage layer. Adds a few minutes. Map coverage runs only."))
        form.addRow(with_help(self.publish_sites, self.publish_sites,
            "Before the run, reloads the camera sites from the installation sheet so newly added sites are included. When the run finishes without failures, updates the map's list of this provider's viewsheds and its camera sites, so the map shows coverage for the new cameras. Skipped if the output folder is missing viewsheds the map already shows. Map coverage runs only."))
        form.addRow(with_help(self.publish_metrics, self.publish_metrics,
            "After publishing, also recalculates land coverage for every division and camera and refreshes the copies of the divisions the map loads, so the results panel includes the new viewsheds. Divisions the new viewsheds do not reach keep their saved results, so this usually takes a few minutes; it takes about an hour when the land, water or ownership data has changed. Leave it off for test runs."))
        form.addRow(with_help("Maximum distance", self.radius,
            "How far from each camera to check visibility. Larger distances cover more ground and take more time and memory."), self.radius)
        form.addRow(with_help("Analysis cell size", self.cell_size,
            "The size of each terrain square used in the calculation. Smaller squares keep more detail but use more time and memory; they cannot add detail missing from the elevation data."), self.cell_size)
        form.addRow(with_help("Parallel cameras", self.jobs, jobs_help()), self.jobs)

        form.addRow(reset_button("Run settings", [
            self.mode, self.products, self.combined, self.publish_sites, self.publish_metrics,
            self.radius, self.cell_size, self.jobs,
        ]))

        # these are still the runner's defaults; the advanced tab just keeps setup compact
        self.advanced = QWidget()
        advanced_layout = QVBoxLayout(self.advanced)
        web_group = QGroupBox("Map shape detail")
        web_form = QFormLayout(web_group)
        web_form.setSpacing(10)
        web_form.addRow(with_help("Grid resolution", self.web_resolution,
            "The size of each square used for the map's coverage shapes. Larger values make simpler shapes but lose small details. Exact shapes are unchanged."), self.web_resolution)
        web_form.addRow(with_help("Simplify tolerance", self.simplify,
            "How much small edge detail to remove from map shapes, in meters. Higher values make simpler outlines; 0 skips this step."), self.simplify)
        web_form.addRow(with_help("Smoothing passes", self.smooth_iterations,
            "How many times to round off corners in map shapes. More passes make softer edges; 0 leaves the corners unchanged."), self.smooth_iterations)
        web_form.addRow(with_help("Minimum patch cells", self.patch_cells,
            "Removes small groups of grid squares from map shapes, including small gaps. Higher values remove larger patches; 0 keeps them all."), self.patch_cells)
        web_form.addRow(with_help(self.web_majority, self.web_majority,
            "Reduces isolated specks and tiny holes in map coverage. A square is visible when at least 5 of its 9 neighboring squares, including itself, are visible."))
        web_form.addRow(with_help(self.web_clip, self.web_clip,
            "Trims map coverage to the Pacific Northwest land boundary, removing coverage over the ocean. Exact shapes are unchanged."))
        web_form.addRow(reset_button("Map shape detail", [
            self.web_resolution, self.simplify, self.smooth_iterations,
            self.patch_cells, self.web_majority, self.web_clip,
        ]))
        advanced_layout.addWidget(web_group)
        advanced_layout.addStretch(1)
        # repeat-run choices matter to everyone, so they stay on the run settings tab
        self.files_group = QGroupBox("Files and repeat runs")
        files_group = self.files_group
        files_layout = QVBoxLayout(files_group)
        files_layout.addWidget(with_help(self.exact, self.exact,
            "Also saves shapes that follow the 10 m analysis grid without the map's smoothing. Uncheck to skip these files in a full run. Exact shapefile runs always create them."))
        files_layout.addWidget(with_help(self.keep_dems, self.keep_dems,
            "Keeps the temporary terrain files made for each camera so you can inspect them later. This uses extra disk space."))
        files_layout.addWidget(with_help(self.overwrite, self.overwrite,
            "Recalculates cameras that already have completed results. Leave unchecked to reuse completed work and resume an interrupted run."))
        files_layout.addWidget(reset_button("Files and repeat runs", [
            self.exact, self.keep_dems, self.overwrite,
        ]))

        return group

    def sync_finishing_options(self) -> None:
        full_run = self.products.currentData() is None
        self.combined.setEnabled(full_run)
        self.publish_sites.setEnabled(full_run)
        # metrics are checked against the published manifests
        self.publish_metrics.setEnabled(full_run and self.publish_sites.isChecked())

    def build_progress(self) -> QGroupBox:
        group = QGroupBox("Progress")
        layout = QVBoxLayout(group)
        self.status = QLabel(READY_TEXT)
        self.status.setWordWrap(True)
        # a failed run names its saved log here, ready to copy
        self.status.setTextInteractionFlags(qt_enum(Qt, "TextInteractionFlag", "TextSelectableByMouse"))
        self.overall = QProgressBar()
        self.overall.setRange(0, 1000)
        self.overall.setValue(0)
        self.overall.setFormat("%p%")
        # screen readers still hear what the percentage measures
        self.overall.setAccessibleName("Overall progress")
        self.elapsed = QLabel("Elapsed: 0s")
        self.elapsed.setObjectName("elapsed")
        self.awake_note = QLabel("The computer stays awake until this finishes.")
        self.awake_note.setObjectName("elapsed")
        self.awake_note.setToolTip(
            "Sleep is held off while a task runs, so long runs are not paused overnight. "
            "The screen can still turn off."
        )
        self.awake_note.hide()
        self.spinner = Spinner()
        self.spinner.hide()
        step = QHBoxLayout()
        step.addWidget(self.spinner)
        step.addWidget(self.status, 1)
        layout.addLayout(step)
        layout.addWidget(self.overall)
        timing = QHBoxLayout()
        timing.addWidget(self.elapsed)
        timing.addStretch(1)
        timing.addWidget(self.awake_note)
        layout.addLayout(timing)

        return group

    def build_buttons(self) -> QHBoxLayout:
        layout = QHBoxLayout()
        self.start_button = QPushButton("Start run")
        self.start_button.setObjectName("startButton")
        self.start_button.clicked.connect(self.start_run)
        self.cancel_button = QPushButton("Cancel")
        self.cancel_button.clicked.connect(self.cancel_run)
        self.open_output_button = QPushButton("Open output folder")
        self.open_output_button.clicked.connect(self.open_output)
        self.open_qgis_button = QPushButton("Open review map in QGIS")
        self.open_qgis_button.clicked.connect(self.open_in_qgis)
        layout.addWidget(self.start_button)
        layout.addWidget(self.cancel_button)
        layout.addStretch(1)
        layout.addWidget(self.open_output_button)
        layout.addWidget(self.open_qgis_button)

        return layout

    def run_paths(self, provider: str | None = None) -> tuple[Path, Path]:
        """the sites file and output folder for one provider of an All providers run,
        or the ones on the Inputs tab"""
        if provider:
            return sites_path(provider), provider_output(provider, self.test_outputs)

        return self.sites.path(), self.output.path()

    def runner_arguments(self, provider: str | None = None, last: bool = True) -> list[str]:
        """the runner's command line; an All providers run leaves the steps that read every
        provider's coverage to its last provider"""
        sites, output = self.run_paths(provider)
        arguments = [
            str(RUNNER),
            "--qgis-app",
            str(self.qgis_runtime.root),
            "--sites",
            str(sites),
            "--dem-dir",
            str(self.dems.path()),
            "--output-dir",
            str(output),
            "--mode",
            str(self.mode.currentData()),
            "--radius-miles",
            str(self.radius.value()),
            "--cell-size",
            str(self.cell_size.value()),
            "--web-resolution",
            str(self.web_resolution.value()),
            "--simplify-tolerance",
            str(self.simplify.value()),
            "--smooth-iterations",
            str(self.smooth_iterations.value()),
            "--min-web-patch-cells",
            str(self.patch_cells.value()),
            "--jobs",
            str(self.jobs.value()),
            "--json-progress",
        ]
        arguments.append(
            "--web-majority-filter" if self.web_majority.isChecked() else "--no-web-majority-filter"
        )
        arguments.append("--web-clip" if self.web_clip.isChecked() else "--no-web-clip")
        shapefiles = self.products.currentData()

        if shapefiles:
            arguments += ["--shapefiles-only", shapefiles]

        # exact shapefiles are built from the exact polygons, so the checkbox cannot skip them
        if not self.exact.isChecked() and shapefiles != "exact":
            arguments.append("--skip-exact-polygons")

        if self.combined.isChecked() and not shapefiles and last:
            arguments.append("--combined-coverage")

        if self.publish_sites.isChecked() and not shapefiles:
            arguments.append("--publish-site-data")

            if self.publish_metrics.isChecked() and last:
                arguments.append("--publish-metrics")

        if self.keep_dems.isChecked():
            arguments.append("--keep-working-dems")

        if self.overwrite.isChecked():
            arguments.append("--overwrite")

        return arguments

    def validate_paths(self) -> bool:
        problems = []

        providers = list(PROVIDER_LABELS) if self.all_providers() else [None]

        for provider in providers:
            sites, _ = self.run_paths(provider)
            if not sites.is_file():
                problems.append(f"Sites file not found: {sites}")

        if not self.dems.path().is_dir():
            problems.append(f"Terrain files folder not found: {self.dems.path()}")

        clip_needed = self.web_clip.isChecked() and self.products.currentData() != "exact"
        if clip_needed and not DEFAULT_CLIP_BOUNDARY.is_file():
            problems.append(f"Web clip boundary not found: {DEFAULT_CLIP_BOUNDARY}")

        if not self.qgis_runtime.root.is_dir():
            problems.append(f"QGIS not found: {self.qgis_runtime.root}")

        full_run = self.products.currentData() is None
        packaging = full_run and (self.publish_sites.isChecked() or self.combined.isChecked())
        if packaging and not find_tippecanoe():
            problems.append(
                "tippecanoe not found; publishing and the combined coverage need it to build "
                "the Mapbox tilesets. Install it with: brew install tippecanoe"
            )

        if problems:
            QMessageBox.critical(self, "Cannot start", "\n".join(problems))
            return False

        return True

    def release_arguments(self) -> list[str]:
        arguments = [str(RELEASE_BUILDER), "--qgis-app", str(self.qgis_runtime.root), "--json-progress"]

        if self.release_upload.isChecked():
            arguments.append("--publish")

        return arguments

    def metrics_arguments(self) -> list[str]:
        return [str(RUNNER), "--qgis-app", str(self.qgis_runtime.root), "--metrics-only", "--json-progress"]

    def start_run(self) -> None:
        if self.process.state() != PROCESS_NOT_RUNNING or self.planner.state() != PROCESS_NOT_RUNNING:
            return

        if self.setup_blocks_run():
            return

        if self.standalone:
            if not self.qgis_runtime.root.is_dir():
                QMessageBox.critical(self, "Cannot start", f"QGIS not found: {self.qgis_runtime.root}")
                return
        elif not self.validate_paths():
            return

        if self.standalone == "release":
            upload = (
                "then upload them as the latest GitHub release" if self.release_upload.isChecked()
                else "without uploading them"
            )
            summary = (
                "This run will build no viewsheds. It packages the viewsheds already on the map "
                f"into Oregon, Washington and combined shapefile downloads in {RELEASE_OUTPUT}, {upload}."
            )

            if self.confirm(summary):
                self.launch("release", self.release_arguments(), "Starting the data release…")
        elif self.standalone == "metrics":
            summary = (
                "This run will build no viewsheds. It rebuilds the coverage metrics from every "
                "provider's published coverage and saves them to the division files the map loads."
            )

            if self.confirm(summary):
                self.launch("metrics", self.metrics_arguments(), "Starting the coverage metrics…")
        elif self.all_providers():
            providers = list(PROVIDER_LABELS)
            self.plan_run([
                (provider, self.runner_arguments(provider, last=index == len(providers) - 1))
                for index, provider in enumerate(providers)
            ])
        else:
            self.plan_run([(None, self.runner_arguments())])

    def plan_run(self, runs: list[tuple[str | None, list[str]]]) -> None:
        """asks the runner what each run would build, one after another without blocking the
        window, before confirming; runs are (provider, arguments), with no provider for one run"""
        self.plan_runs = runs
        self.plans: list[tuple[str | None, dict | None, str]] = []
        self.status_before_plan = self.status.text()
        self.status.setText("Checking what this run will do…")
        self.next_plan()
        self.set_idle(False)

    def next_plan(self) -> None:
        self.plan_output = ""
        _, arguments = self.plan_runs[len(self.plans)]
        self.planner.start(sys.executable, [*arguments, "--plan"])

        if not self.planner.waitForStarted(5000):
            self.plan_finished(1, None)

    def read_plan(self) -> None:
        self.plan_output += bytes(self.planner.readAllStandardOutput()).decode("utf-8", errors="replace")

    def plan_finished(self, exit_code: int, _status: QProcess.ExitStatus) -> None:
        self.read_plan()

        if self.planner.property("cancelled"):
            self.planner.setProperty("cancelled", False)
            self.set_idle(True)
            self.status.setText(self.status_before_plan)
            return

        lines = self.plan_output.strip().splitlines()

        try:
            plan = json.loads(lines[-1]) if exit_code == 0 and lines else None
        except json.JSONDecodeError:
            plan = None

        # the run would likely stop on the same problem, so name it before starting
        problem = next((line for line in reversed(lines) if line.startswith("ERROR:")), "")
        provider, _ = self.plan_runs[len(self.plans)]
        self.plans.append((provider, plan, problem.removeprefix("ERROR:").strip()))

        if len(self.plans) < len(self.plan_runs):
            self.next_plan()
            return

        self.set_idle(True)
        self.status.setText(self.status_before_plan)

        if self.confirm(self.plan_summary()):
            if self.plan_runs[0][0]:
                self.queue = list(self.plan_runs)
                self.queue_total = len(self.queue)
                self.launch_next()
            else:
                self.launch("run", self.plan_runs[0][1], "Starting GDAL runner…")

    def plan_summary(self) -> str:
        """one paragraph per provider checked, or one sentence for a single run"""
        overwrite, shapefiles = self.overwrite.isChecked(), self.products.currentData()
        paragraphs = []

        for index, (provider, plan, problem) in enumerate(self.plans):
            label = PROVIDER_LABELS[provider] if provider else self.provider.currentText()
            lead = f"For {label}, it will" if provider else "This run will"

            if plan:
                paragraphs.append(run_summary(plan, label, overwrite, shapefiles, lead, sheet=index == 0))
            else:
                where = f" for {label}" if provider else ""
                paragraphs.append(
                    f"Could not check which cameras this run will build{where}"
                    + (f": {problem}" if problem else ".")
                )

        if len(self.plans) > 1:
            paragraphs.insert(0, "This run updates each provider in turn.")

        return "\n\n".join(paragraphs)

    def confirm(self, summary: str) -> bool:
        box = QMessageBox(self)
        box.setWindowTitle("Start this run?")
        box.setText(summary)
        start = box.addButton("Start", MESSAGE_ACCEPT_ROLE)
        box.addButton(MESSAGE_CANCEL)
        box.setDefaultButton(start)
        box.exec()

        return box.clickedButton() is start

    def launch_next(self) -> None:
        """starts the next provider of an All providers run, keeping the log of the ones before"""
        provider, arguments = self.queue.pop(0)
        self.queue_provider = provider
        self.queue_index = self.queue_total - len(self.queue)
        self.launch("run", arguments, "Starting GDAL runner…", keep_log=self.queue_index > 1)
        self.add_log(f"--- {self.queue_prefix().rstrip(': ')} ---")

    def start_dem_download(self) -> None:
        if self.process.state() != PROCESS_NOT_RUNNING:
            return

        arguments = [str(DEM_FETCHER), "--dem-dir", str(self.dems.path()), "--json-progress"]
        self.launch("dems", arguments, "Starting the DEM download…")

    def launch(self, task: str, arguments: list[str], starting: str, keep_log: bool = False) -> None:
        self.task = task
        self.output_buffer = ""

        # the queue's later providers and the checks carry on the run's log, log file, bar and clock
        if not keep_log:
            self.log.clear()
            self.save_log(task, arguments)
            self.started = time.monotonic()
            self.started_at = time.time()
            self.overall.setValue(0)
        elif self.log_path and not self.log_file:
            try:
                self.log_file = self.log_path.open("a", encoding="utf-8")
            except OSError:
                pass

        self.status.setText(self.queue_prefix() + starting)
        self.set_idle(False)
        self.elapsed_timer.start(1000)
        self.process.start(sys.executable, arguments)

        if not self.process.waitForStarted(5000):
            self.add_log(self.process.errorString())
            self.close_log()
            self.elapsed_timer.stop()
            self.status.setText(self.failure_text("Could not start the runner"))
            self.queue = []
            self.queue_provider = None
            self.set_idle(True)

    def save_log(self, task: str, arguments: list[str]) -> None:
        """starts a log file for the run, named so the newest sorts last"""
        self.close_log()

        try:
            LOG_DIR.mkdir(parents=True, exist_ok=True)
            self.log_path = LOG_DIR / f"{time.strftime('%Y%m%d-%H%M%S')}-{task}.log"
            self.log_file = self.log_path.open("w", encoding="utf-8")
            self.log_file.write(" ".join([sys.executable, *arguments]) + "\n")
        except OSError:
            # a full or read-only disk should not stop the run itself
            self.log_path = None

        self.copy_log_button.setEnabled(True)
        self.open_log_button.setEnabled(self.log_path is not None)

    def add_log(self, line: str) -> None:
        self.log.appendPlainText(line)

        if self.log_file:
            try:
                self.log_file.write(line + "\n")
                # flushed per line, so the file is complete even if the window is closed mid-run
                self.log_file.flush()
            except OSError:
                pass

    def close_log(self) -> None:
        if self.log_file:
            self.log_file.close()
            self.log_file = None

    def failure_text(self, stopped: str) -> str:
        """explains a failed run in plain words and says where its log is saved"""
        explanation = run_errors.explain(self.log.toPlainText())
        saved = f" The full log is saved at {self.log_path}." if self.log_path else ""

        return f"{explanation}{saved}" if explanation else f"{stopped}; review the log.{saved}"

    def read_output(self) -> None:
        chunk = bytes(self.process.readAllStandardOutput()).decode("utf-8", errors="replace")
        self.output_buffer += chunk
        lines = self.output_buffer.split("\n")
        self.output_buffer = lines.pop()

        for line in lines:
            self.handle_line(line.rstrip())

    def handle_line(self, line: str) -> None:
        if not line:
            return

        if line.startswith(PROGRESS_PREFIX):
            try:
                payload = json.loads(line[len(PROGRESS_PREFIX) :])
            except json.JSONDecodeError:
                self.add_log(line)
                return

            percent = float(payload.get("percent", 0))
            # each provider of an All providers run fills its share of the bar
            if self.queue_provider:
                percent = (self.queue_index - 1 + percent / 100) / self.queue_total * 100

            self.overall.setValue(round(percent * 10))
            # GDAL callbacks report a percent with no detail, so the last status stays up
            detail = payload.get("detail")
            if not detail:
                return

            site = payload.get("site_name")
            prefix = (
                f"Camera {payload.get('site_index')}/{payload.get('site_total')}: {site} — "
                if site
                else ""
            )
            self.status.setText(self.queue_prefix() + prefix + str(detail))

            return

        self.add_log(line)
        scrollbar = self.log.verticalScrollBar()
        scrollbar.setValue(scrollbar.maximum())

    def queue_prefix(self) -> str:
        if not self.queue_provider:
            return ""

        return f"{PROVIDER_LABELS[self.queue_provider]} ({self.queue_index} of {self.queue_total}): "

    def run_finished(self, exit_code: int, _status: QProcess.ExitStatus) -> None:
        if self.output_buffer:
            self.handle_line(self.output_buffer)
            self.output_buffer = ""

        if self.task == "run" and self.queue_provider and exit_code == 0 and self.queue:
            self.launch_next()
            return

        self.close_log()

        if self.task == "checks":
            # a cancelled check has no exit code worth reading
            self.checks_finished(exit_code if _status == PROCESS_NORMAL_EXIT else -1)
            return

        if self.task == "run" and self.queue_provider:
            self.finish_queue(exit_code)
            return

        self.elapsed_timer.stop()

        if self.task == "dems":
            if exit_code == 0:
                self.overall.setValue(1000)

            self.status.setText(
                "DEMs downloaded" if exit_code == 0
                else "Download cancelled — finished tiles are kept" if exit_code == 130
                else self.failure_text(f"Download stopped with exit code {exit_code}")
            )
            self.set_idle(True)
            self.notify_if_long()
            self.refresh_setup()
            return

        # a run that changed the map's data is checked before it counts as done
        published = exit_code == 0 and (
            self.task == "metrics" or (self.task == "run" and self.publish_sites.isChecked() and not self.products.currentData())
        )

        if self.task == "release" and exit_code == 0:
            self.overall.setValue(1000)
            self.status.setText(
                "Release uploaded — the README's download links now serve it"
                if self.release_upload.isChecked()
                else "Release built — the zips are in the output folder"
            )
        elif self.task == "release":
            self.status.setText(
                "Release cancelled"
                if exit_code == 130
                else self.failure_text(f"Release stopped with exit code {exit_code}")
            )
        elif self.task == "metrics" and exit_code == 0:
            self.overall.setValue(1000)
            self.status.setText("Metrics rebuilt — review and commit the changed data files")
        elif self.task == "metrics":
            self.status.setText(
                "Metrics cancelled — finished division types are kept for the next run"
                if exit_code == 130
                else self.failure_text(f"Metrics stopped with exit code {exit_code}")
            )
        elif exit_code == 0:
            self.overall.setValue(1000)

            if self.products.currentData():
                self.status.setText("Run complete — shapefiles are in the output folder")
            elif self.mode.currentData() == "sample":
                self.status.setText("Run complete — open the review map in QGIS to check the test cameras")
            elif self.publish_sites.isChecked():
                self.status.setText("Run complete — outputs are ready and site data is published")
            else:
                self.status.setText("Run complete — outputs and manifest are ready")
        elif exit_code == 130:
            self.status.setText("Run cancelled — completed cameras remain resumable")
        else:
            self.status.setText(self.failure_text(f"Run stopped with exit code {exit_code}"))

        self.wrap_up(published, sites=self.task == "run")

    def wrap_up(self, published: bool, sites: bool) -> None:
        """runs the checks after a run that changed the map's data, or finishes now"""
        if not published:
            self.set_idle(True)
            self.notify_if_long()
            return

        self.run_status = self.status.text()
        self.sites_published = sites
        self.launch("checks", [str(CHECKS_RUNNER)], "Checking the updated data…", keep_log=True)
        self.add_log("--- Checks ---")

    def checks_finished(self, exit_code: int) -> None:
        """reports the checks, then lists the steps still done by hand"""
        self.elapsed_timer.stop()
        done = self.run_status.split(" — ")[0]

        if exit_code == 0:
            self.status.setText(f"{done} — checks passed; finish the steps listed to complete the update")
        elif exit_code == 1:
            saved = f" The full log is saved at {self.log_path}." if self.log_path else ""
            self.status.setText(f"{done}, but some checks failed — see the end of the run log before publishing.{saved}")
        else:
            self.status.setText(f"{done} — the checks were stopped before they finished")

        self.set_idle(True)
        self.notify_if_long()

        if exit_code == 0:
            self.show_manual_steps()

    def show_manual_steps(self) -> None:
        steps = update_steps.manual_steps(self.sites_published, self.started_at)

        if not steps:
            return

        box = QMessageBox(self)
        box.setWindowTitle("Finish the update")
        box.setText("The checks passed. These steps are still done by hand:")
        box.setInformativeText("\n\n".join(f"{index}. {step}" for index, step in enumerate(steps, start=1)))
        box.exec()

    def notify_if_long(self) -> None:
        if time.monotonic() - self.started > NOTIFY_AFTER_SECONDS:
            notify(self, self.status.text())

    def finish_queue(self, exit_code: int) -> None:
        """reports an All providers run, naming the provider it stopped at"""
        label = PROVIDER_LABELS[self.queue_provider]
        done = self.queue_index - (exit_code != 0)
        self.elapsed_timer.stop()

        if exit_code == 0:
            self.overall.setValue(1000)
            self.status.setText(
                f"All {self.queue_total} providers complete — outputs are ready and site data is published"
                if self.publish_sites.isChecked()
                else f"All {self.queue_total} providers complete — outputs and manifests are ready"
            )
        else:
            where = f"{label} ({self.queue_index} of {self.queue_total})"
            stopped = (
                f"{where} was cancelled; completed cameras remain resumable." if exit_code == 130
                else f"{where}: {self.failure_text(f'Stopped with exit code {exit_code}')}"
            )
            kept = f" The {done} providers before it finished." if done > 1 else (
                " The provider before it finished." if done else ""
            )
            # the combined coverage and metrics run with the last provider, so they were skipped
            skipped = " The combined coverage and metrics were not rebuilt." if self.queue else ""
            self.status.setText(f"{stopped}{kept}{skipped}")

        self.queue = []
        self.queue_provider = None
        self.wrap_up(exit_code == 0 and self.publish_sites.isChecked(), sites=True)

    def cancel_run(self) -> None:
        if self.planner.state() != PROCESS_NOT_RUNNING:
            self.planner.setProperty("cancelled", True)
            self.planner.kill()
            return

        if self.process.state() == PROCESS_NOT_RUNNING:
            return

        self.status.setText("Cancelling the active GDAL command…")

        if sys.platform == "win32":
            # taskkill reaches the active GDAL child process too
            QProcess.startDetached(
                "taskkill.exe",
                ["/PID", str(self.process.processId()), "/T", "/F"],
            )
        else:
            self.process.terminate()

        QTimer.singleShot(5000, self.kill_if_running)

    def kill_if_running(self) -> None:
        if self.process.state() != PROCESS_NOT_RUNNING:
            self.process.kill()

    def update_elapsed(self) -> None:
        seconds = int(time.monotonic() - self.started)
        minutes, seconds = divmod(seconds, 60)
        hours, minutes = divmod(minutes, 60)

        if hours:
            text = f"{hours}h {minutes}m {seconds}s"
        elif minutes:
            text = f"{minutes}m {seconds}s"
        else:
            text = f"{seconds}s"

        self.elapsed.setText(f"Elapsed: {text}")

    def output_folder(self) -> Path:
        # an All providers run writes to each provider's folder under outputs
        run_output = PROJECT_ROOT / "outputs" if self.all_providers() else self.output.path()

        return {"release": RELEASE_OUTPUT, "metrics": PROJECT_ROOT / "data/live"}.get(
            self.standalone, run_output
        )

    def set_idle(self, idle: bool) -> None:
        self.settings.setEnabled(idle)
        self.preset.setEnabled(idle)
        self.release_upload.setEnabled(idle)

        # the few seconds spent checking what a run will do need no sleep held off
        awake = not idle and self.planner.state() == PROCESS_NOT_RUNNING

        if idle:
            self.spinner.stop()
        else:
            self.spinner.start()

        if awake:
            self.keep_awake.start()
        else:
            self.keep_awake.stop()

        self.awake_note.setVisible(awake and KeepAwake.supported())

        self.start_button.setEnabled(idle)
        self.cancel_button.setEnabled(not idle)
        self.open_output_button.setEnabled(idle and self.output_folder().exists())
        exact = self.output.path() / "camera_viewsheds_exact_epsg5070.gpkg"
        web = self.output.path() / "mapbox/camera_viewsheds_web_epsg5070.gpkg"
        building = self.qgis_builder is not None and self.qgis_builder.state() != PROCESS_NOT_RUNNING
        self.open_qgis_button.setEnabled(
            idle and not building and not self.standalone and not self.all_providers() and (exact.exists() or web.exists())
        )

    def open_output(self) -> None:
        self.output_folder().mkdir(parents=True, exist_ok=True)
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(self.output_folder())))

    def open_in_qgis(self) -> None:
        combined = self.output.path() / "camera_viewsheds_exact_epsg5070.gpkg"
        web = self.output.path() / "mapbox/camera_viewsheds_web_epsg5070.gpkg"
        review_project = self.output.path() / "camera_viewsheds_review.qgz"

        if not combined.exists() and not web.exists():
            QMessageBox.information(self, "No polygons yet", "Run the viewshed workflow first.")
            return

        # building the project takes a few seconds, so the window stays responsive meanwhile
        builder = QProcess(self)
        builder.setProcessChannelMode(PROCESS_MERGED_CHANNELS)
        builder.finished.connect(lambda exit_code, _status: self.qgis_project_built(exit_code == 0))
        builder.errorOccurred.connect(
            lambda error: self.qgis_project_built(False) if error == PROCESS_FAILED_TO_START else None
        )
        self.qgis_builder = builder
        self.review_project = review_project
        self.open_qgis_button.setText("Building review map…")
        self.open_qgis_button.setEnabled(False)
        builder.start(
            sys.executable,
            [
                str(QGIS_PROJECT_BUILDER),
                "--qgis-app",
                str(self.qgis_runtime.root),
                "--gpkg",
                str(combined),
                "--web-gpkg",
                str(web),
                "--output",
                str(review_project),
            ],
        )

    def qgis_project_built(self, built: bool) -> None:
        builder = self.qgis_builder
        self.qgis_builder = None
        self.open_qgis_button.setText("Open review map in QGIS")
        self.set_idle(self.process.state() == PROCESS_NOT_RUNNING)

        if not built:
            message = bytes(builder.readAllStandardOutput()).decode("utf-8", errors="replace")
            QMessageBox.critical(
                self,
                "Could not create QGIS project",
                message or builder.errorString(),
            )
            return

        try:
            program, arguments = self.qgis_runtime.qgis_launch(self.review_project)
        except RuntimeError as error:
            QMessageBox.critical(self, "Could not open QGIS", str(error))
            return

        QProcess.startDetached(program, arguments)

    def closeEvent(self, event) -> None:  # noqa: N802
        self.remember_inputs()

        if self.planner.state() != PROCESS_NOT_RUNNING:
            self.cancel_run()
            self.planner.waitForFinished(1000)

        if self.process.state() == PROCESS_NOT_RUNNING:
            self.keep_awake.stop()
            event.accept()
            return

        answer = QMessageBox.question(
            self,
            "Cancel active run?",
            "Closing the window will cancel the runner. Completed cameras remain resumable.",
        )

        if answer == MESSAGE_YES:
            self.cancel_run()
            self.keep_awake.stop()
            event.accept()
        else:
            event.ignore()


def main() -> int:
    app = QApplication(sys.argv)
    apply_dark_theme(app)
    app.setApplicationName("OWDCIC GDAL Viewsheds")
    window = ViewshedWindow()
    window.show()

    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
