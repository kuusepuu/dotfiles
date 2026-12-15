import QtQuick
import qs.config

// A row of tabs as one closed chevron strip, shaped like the power menu and the launcher's categories: flat outer
// ends, each tip nested in the next tab's notch. The active tab is filled; the others are dimmed until hovered.
Row {
    id: root

    property real s: 1
    property var model: []                  // [[id, label], …]
    property string current: ""
    property color accent: Theme.text
    property real h: Math.round(26 * s)
    property real stripWidth: 0             // > 0: every tab gets the same width and the strip fills this

    readonly property real k: Math.round(h * Theme.slant * 0.6)
    readonly property real tabWidth: stripWidth > 0 ? (stripWidth - (model.length - 1) * spacing) / model.length : 0

    signal selected(string id)

    spacing: Math.round(Theme.gap * s) - k

    Repeater {
        model: root.model

        Item {
            id: tab

            required property var modelData
            required property int index
            readonly property bool active: root.current === modelData[0]
            readonly property bool first: index === 0
            readonly property bool last: index === root.model.length - 1

            width: root.tabWidth > 0 ? root.tabWidth : Math.ceil(label.implicitWidth + 2 * root.k + Math.round(18 * root.s))
            height: root.h

            ChevronShape {
                id: shape
                anchors.fill: parent
                accent: tab.active || area.containsMouse ? root.accent : Theme.alpha(root.accent, 0.4)
                fill: Theme.alpha(Theme.mix(Theme.base, root.accent, tab.active ? 0.25 : area.containsMouse ? 0.1 : 0), 0.95)
                bw: Math.max(1, Math.round(Theme.border * root.s))
                k: root.k
                startEdge: tab.first ? "flat" : "notch"
                endEdge: tab.last ? "flat" : "tip"
            }

            Text {
                id: label
                anchors.centerIn: parent
                anchors.horizontalCenterOffset: (tab.first ? 0 : root.k / 2) - (tab.last ? 0 : root.k / 2)
                text: tab.modelData[1]
                color: tab.active ? root.accent : area.containsMouse ? Theme.text : Theme.subtext0
                font.family: Theme.font
                font.pixelSize: Math.round(Theme.fontSizeSmall * root.s)
                font.bold: true

                Behavior on color {
                    ColorAnimation { duration: Theme.animFast }
                }
            }

            MouseArea {
                id: area
                anchors.fill: parent
                containmentMask: shape
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.selected(tab.modelData[0])
            }
        }
    }
}
