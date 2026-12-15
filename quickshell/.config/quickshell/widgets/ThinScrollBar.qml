import QtQuick
import QtQuick.Controls
import qs.config

// Thin themed scroll bar for popup lists, shown whenever the list overflows so it is clear there is more:
//   ScrollBar.vertical: ThinScrollBar { s: root.s; accent: … }
ScrollBar {
    id: root

    property real s: 1
    property color accent: Theme.text

    policy: size < 1 ? ScrollBar.AlwaysOn : ScrollBar.AlwaysOff
    minimumSize: 0.12
    padding: 0
    implicitWidth: Math.max(2, Math.round(4 * s))

    contentItem: Rectangle {
        implicitWidth: root.implicitWidth
        radius: width / 2
        color: root.pressed ? root.accent : root.hovered ? Theme.overlay1 : Theme.surface2

        Behavior on color {
            ColorAnimation { duration: Theme.animFast }
        }
    }

    background: Rectangle {
        implicitWidth: root.implicitWidth
        radius: width / 2
        color: Theme.alpha(Theme.surface0, 0.6)
    }
}
