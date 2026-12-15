import QtQuick
import QtQuick.Controls
import Quickshell
import qs.config
import qs.services
import qs.widgets
import "../lib/format.mjs" as Format

// Hub controls + tracked time over a calendar range: range tabs, a search box, the range's breakdown (days or
// months), and its apps and sites side by side. Every list scrolls past a fixed number of rows, so the popup's
// height is bounded however much has been tracked. ⇥ / ⇧⇥ change the range, Esc clears the search, then closes.
Column {
    id: root

    property real s: 1
    property color accent: Theme.teal
    property bool open: false               // the popup is showing: only then does the hub send the range
    property string tab: "day"

    readonly property var tabs: [["day", "Day"], ["week", "Week"], ["month", "Month"], ["year", "Year"], ["all", "All"]]
    readonly property real w: Math.round(560 * s)
    readonly property real gap: Math.round(18 * s)          // between the Apps and Sites columns
    readonly property real rail: Math.round(12 * s)         // kept free at the right of each list for its scroll bar
    readonly property int maxListRows: 8
    readonly property int maxBreakdownRows: 7

    // The range with the open interval added; null until the hub has sent it
    readonly property var stats: Hub.live(Hub.ranges[`range:${tab}`] ?? null)
    readonly property string query: search.text
    readonly property var allApps: stats?.apps ?? []
    readonly property var allDomains: stats?.domains ?? []
    // Both columns are as many rows tall as the longer list (before the search), up to maxListRows
    readonly property int listRows: Math.max(1, Math.min(maxListRows, Math.max(allApps.length, allDomains.length)))

    // Breakdown rows: the whole period, rows still to come included
    readonly property var rows: {
        const d = stats;
        if (!d || tab === "day") return [];
        const b = d.buckets;
        return b.map((x, i) => {
            const next = i + 1 < b.length ? b[i + 1].at : d.to;
            return {
                at: x.at,
                label: Format.bucketLabel(tab, x.at),
                secs: x.secs,
                future: x.at > Hub.now,
                current: x.at <= Hub.now && Hub.now < next,
            };
        });
    }
    readonly property int currentRow: rows.findIndex(r => r.current)
    readonly property real rowMax: Math.max(1, ...rows.map(r => r.secs))

    // The breakdown's row height, from the font, so the list is exactly n rows tall
    readonly property real lineH: Math.ceil(small.height) + Math.round(6 * s)

    property bool _placed: false

    signal closeRequested

    function cycle(d) {
        const i = tabs.findIndex(t => t[0] === tab);
        tab = tabs[(i + d + tabs.length) % tabs.length][0];
    }

    // Scrolls the breakdown to the current row and the lists to the top, once the range is here
    function _place() {
        apps.toTop();
        sites.toTop();
        if (rows.length === 0) return;      // not here yet (or Day): onRowsChanged comes back
        _placed = true;
        breakdown.forceLayout();
        breakdown.positionViewAtIndex(Math.max(0, currentRow), ListView.Contain);
    }

    onOpenChanged: {
        if (open) {
            Hub.view(tab);
            _placed = false;
            Qt.callLater(_place);
            search.focusInput();
        } else {
            Hub.view(null);
            search.clear();
        }
    }
    onTabChanged: {
        if (open) Hub.view(tab);
        _placed = false;
        Qt.callLater(_place);
    }
    onRowsChanged: if (open && !_placed) Qt.callLater(_place)
    onQueryChanged: {
        apps.toTop();
        sites.toTop();
    }

    spacing: Math.round(8 * s)

    FontMetrics {
        id: small
        font.family: Theme.font
        font.pixelSize: Math.round(Theme.fontSizeSmall * root.s)
    }

    TextMetrics {
        id: labelMetrics
        font: small.font
        text: "Nov 2026"
    }

    TextMetrics {
        id: timeMetrics
        font: small.font
        text: "888h 88m"
    }

    // ── Header: status, restart, power ─────────────────────────────────────
    Item {
        width: root.w
        height: power.height

        Label {
            anchors.verticalCenter: parent.verticalCenter
            s: root.s
            text: `${Icons.hub}  Hub`
            color: root.accent
            font.bold: true
        }

        Row {
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            spacing: Math.round(8 * root.s)

            Label {
                anchors.verticalCenter: parent.verticalCenter
                s: root.s
                size: Theme.fontSizeSmall
                text: ({ off: "Off", starting: "Starting…", on: "On", stopping: "Stopping…", error: "Error" })[Hub.status]
                color: Hub.status === "error" ? Theme.red : Theme.subtext0
            }

            IconButton {
                s: root.s
                text: Icons.reboot
                accent: Theme.subtext0
                visible: Hub.on || Hub.status === "error"
                onClicked: Hub.restart()
            }

            IconButton {
                id: power
                s: root.s
                text: Icons.power
                accent: Hub.on || Hub.status === "starting" ? Theme.red : Theme.green
                onClicked: Hub.toggle()
            }
        }
    }

    Label {
        visible: !Hub.on
        width: root.w
        s: root.s
        size: Theme.fontSizeSmall
        wrapMode: Text.WordWrap
        color: Hub.status === "error" ? Theme.red : Theme.subtext0
        text: Hub.status === "error" ? Hub.error : "Nothing is tracked while the hub is off."
    }

    // ── Range tabs + search ────────────────────────────────────────────────
    ChevronTabs {
        visible: Hub.on
        s: root.s
        model: root.tabs
        current: root.tab
        accent: root.accent
        stripWidth: root.w
        onSelected: id => root.tab = id
    }

    SearchField {
        id: search
        visible: Hub.on
        width: root.w
        s: root.s
        accent: root.accent
        placeholder: "Search apps and sites    ⇥ next range"
        keyFilter: e => {
            if (e.key === Qt.Key_Tab) root.cycle(1);
            else if (e.key === Qt.Key_Backtab) root.cycle(-1);
            else return false;
            return true;
        }
        onEscaped: root.closeRequested()
    }

    // ── The range: total, then the breakdown ───────────────────────────────
    Item {
        visible: Hub.on
        width: root.w
        height: titleLabel.implicitHeight

        Label {
            id: titleLabel
            s: root.s
            text: root.stats ? Format.rangeTitle(root.tab, root.stats.from) : root.tabs.find(t => t[0] === root.tab)[1]
            color: root.accent
            font.bold: true
        }

        Label {
            anchors.right: parent.right
            anchors.rightMargin: root.rail
            s: root.s
            text: root.stats ? Format.formatDuration(root.stats.total) : "–"
            font.bold: true
        }
    }

    ListView {
        id: breakdown

        readonly property int shown: Math.min(root.maxBreakdownRows, root.rows.length)

        visible: Hub.on && root.rows.length > 0
        width: root.w
        height: shown * root.lineH + Math.max(0, shown - 1) * spacing
        spacing: Math.round(1 * root.s)
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: ScriptModel {
            values: root.rows
            objectProp: "at"
        }

        delegate: HubBreakdownRow {
            width: breakdown.width - root.rail
            height: root.lineH
            s: root.s
            max: root.rowMax
            labelWidth: Math.ceil(labelMetrics.advanceWidth) + Math.round(12 * root.s)
            timeWidth: Math.ceil(timeMetrics.advanceWidth)
        }

        ScrollBar.vertical: ThinScrollBar {
            s: root.s
            accent: Theme.lavender
        }
    }

    // ── Apps | Sites ───────────────────────────────────────────────────────
    Row {
        visible: Hub.on && root.stats !== null
        spacing: 0

        HubUsageColumn {
            id: apps
            width: (root.w - root.gap) / 2
            s: root.s
            title: "Apps"
            all: root.allApps
            count: root.stats?.appCount ?? 0
            query: root.query
            rows: root.listRows
            rail: root.rail
            color: root.accent
        }

        Item {
            width: root.gap
            height: parent.height

            Rectangle {
                anchors.horizontalCenter: parent.horizontalCenter
                width: 1
                height: parent.height
                color: Theme.surface1
            }
        }

        HubUsageColumn {
            id: sites
            width: (root.w - root.gap) / 2
            s: root.s
            title: "Sites"
            all: root.allDomains
            count: root.stats?.domainCount ?? 0
            query: root.query
            rows: root.listRows
            rail: root.rail
            color: Theme.sapphire
        }
    }
}
