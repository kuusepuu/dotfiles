import QtQuick
import qs.config
import qs.widgets
import "../lib/format.mjs" as Format

// One row of the hub popup's breakdown: label · bar · time on one line. Rows still to come are dimmed, the
// current one is highlighted.
Item {
    id: row

    required property var modelData         // { label, secs, future, current }
    property real s: 1
    property real max: 1
    property real labelWidth: Math.round(70 * s)
    property real timeWidth: Math.round(60 * s)
    property real barH: Math.max(2, Math.round(4 * s))
    property color accent: Theme.lavender

    readonly property color tint: modelData.current ? accent : modelData.future ? Theme.overlay0 : Theme.subtext1

    opacity: modelData.future ? 0.55 : 1

    Label {
        id: rowLabel
        anchors.verticalCenter: parent.verticalCenter
        width: row.labelWidth
        s: row.s
        size: Theme.fontSizeSmall
        text: row.modelData.label
        color: row.tint
        font.bold: row.modelData.current
    }

    Rectangle {
        anchors.left: rowLabel.right
        anchors.right: rowTime.left
        anchors.rightMargin: Math.round(10 * row.s)
        anchors.verticalCenter: parent.verticalCenter
        height: row.barH
        radius: height / 2
        color: Theme.surface0

        Rectangle {
            width: parent.width * Math.min(1, row.modelData.secs / Math.max(1, row.max))
            height: parent.height
            radius: parent.radius
            color: row.modelData.current ? row.accent : Theme.alpha(row.accent, 0.6)
        }
    }

    Label {
        id: rowTime
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        width: row.timeWidth
        horizontalAlignment: Text.AlignRight
        s: row.s
        size: Theme.fontSizeSmall
        text: row.modelData.secs >= 1 ? Format.formatDuration(row.modelData.secs) : "–"
        color: row.tint
        font.bold: row.modelData.current
    }
}
