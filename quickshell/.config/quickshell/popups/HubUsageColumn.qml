import QtQuick
import QtQuick.Controls
import Quickshell
import qs.config
import qs.widgets
import "../lib/usage.mjs" as Usage

// One of the hub popup's two columns: a heading with a count, over a list of HubUsageRow that scrolls past `rows`
// rows. It stays `rows` rows tall whatever the search leaves, so the popup doesn't jump while typing.
Column {
    id: col

    property real s: 1
    property string title
    property var all: []                    // the range's entries, most time first; bars are scaled to the top one
    property int count: 0                   // how many there are in the range, also those past the end of `all`
    property string query: ""
    property color color: Theme.text
    property int rows: 8
    property real rail: Math.round(12 * s)  // kept free at the right for the scroll bar

    readonly property bool filtering: query.trim() !== ""
    readonly property var items: Usage.filterUsage(all, query)
    readonly property real barH: Math.max(2, Math.round(4 * s))
    readonly property real rowH: Math.ceil(fm.height) + Math.round(3 * s) + barH
    readonly property real rowGap: Math.round(8 * s)

    function toTop() {
        list.positionViewAtBeginning();
    }

    spacing: Math.round(8 * s)

    FontMetrics {
        id: fm
        font.family: Theme.font
        font.pixelSize: Math.round(Theme.fontSizeSmall * col.s)
    }

    Item {
        width: parent.width
        height: colTitle.implicitHeight

        Label {
            id: colTitle
            s: col.s
            text: col.title
            color: col.color
            font.bold: true
        }

        Label {
            anchors.right: parent.right
            anchors.rightMargin: col.rail
            anchors.verticalCenter: parent.verticalCenter
            s: col.s
            size: Theme.fontSizeSmall
            text: col.filtering ? `${col.items.length} of ${col.count}` : String(col.count)
            color: Theme.subtext0
        }
    }

    Item {
        width: parent.width
        height: col.rows * col.rowH + (col.rows - 1) * col.rowGap

        ListView {
            id: list
            anchors.fill: parent
            spacing: col.rowGap
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            model: ScriptModel {
                values: col.items
                objectProp: "name"
            }

            delegate: HubUsageRow {
                width: list.width - col.rail
                height: col.rowH
                s: col.s
                barH: col.barH
                color: col.color
                max: col.all[0]?.secs ?? 1
            }

            ScrollBar.vertical: ThinScrollBar {
                s: col.s
                accent: col.color
            }
        }

        Label {
            visible: col.items.length === 0
            s: col.s
            size: Theme.fontSizeSmall
            text: col.filtering ? "No matches" : "Nothing yet"
            color: Theme.overlay1
        }
    }
}
