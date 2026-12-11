import QtQuick
import qs.config
import qs.widgets
import "../lib/format.mjs" as Format

// One entry of the hub popup's Apps or Sites list: name ······ duration, over a bar scaled to `max`.
// Its height is set by the list (HubUsageColumn), which sizes itself in whole rows.
Item {
    id: root

    required property var modelData         // { name, secs }
    property real s: 1
    property real max: 1
    property real barH: Math.max(2, Math.round(4 * s))
    property color color: Theme.text

    Label {
        id: nameLabel
        width: parent.width - durLabel.implicitWidth - Math.round(8 * root.s)
        s: root.s
        size: Theme.fontSizeSmall
        elide: Text.ElideRight
        text: root.modelData.name
    }

    Label {
        id: durLabel
        anchors.right: parent.right
        s: root.s
        size: Theme.fontSizeSmall
        text: Format.formatDuration(root.modelData.secs)
        color: Theme.subtext0
    }

    Rectangle {
        anchors.bottom: parent.bottom
        width: parent.width
        height: root.barH
        radius: height / 2
        color: Theme.surface0

        Rectangle {
            width: parent.width * Math.min(1, root.modelData.secs / Math.max(1, root.max))
            height: parent.height
            radius: parent.radius
            color: root.color
        }
    }
}
