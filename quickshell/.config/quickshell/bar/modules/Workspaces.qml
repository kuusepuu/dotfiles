import QtQuick
import Quickshell
import Quickshell.Hyprland
import qs.config
import qs.services
import qs.widgets
import ".."

Chevron {
    id: root

    readonly property string monitorName: bar.screen?.name ?? ""
    readonly property var monitor: Hyprland.monitors.values.find(m => m.name === monitorName) ?? null
    readonly property var workspaces: Hyprland.workspaces.values
        .filter(w => w.id > 0 && w.monitor?.name === monitorName)
        .sort((a, b) => a.id - b.id)
    readonly property var activeWs: monitor?.activeWorkspace ?? null

    // Each workspace is a small outlined chevron; they interlock tip → notch like the bar segments
    readonly property real btnW: Math.round(fontSize * 1.9)
    readonly property real miniH: Math.round(h * 0.62)
    readonly property real miniK: Math.round(k * miniH / h)     // same slant angle as the outer chevrons
    readonly property real miniBw: Math.max(1, Math.round(s))
    readonly property real gap: Math.round(2 * s)
    readonly property int count: Math.max(1, workspaces.length)

    side: "left"
    accent: Theme.mauve
    contentWidth0: count * btnW + (count - 1) * gap + miniK

    onScrolled: d => Hypr.focusWorkspace(d > 0 ? "e-1" : "e+1")

    content: Component {
        Item {
            Item {
                anchors.centerIn: parent
                width: root.contentWidth0
                height: root.miniH

                Repeater {
                    model: root.workspaces

                    Item {
                        id: btn

                        required property var modelData
                        required property int index
                        readonly property bool active: modelData === root.activeWs
                        readonly property bool urgent: modelData.urgent
                        readonly property bool hovered: wsMouse.containsMouse

                        x: index * (root.btnW + root.gap)
                        width: root.btnW + root.miniK
                        height: root.miniH

                        ChevronShape {
                            id: shape
                            anchors.fill: parent
                            k: root.miniK
                            bw: root.miniBw
                            startEdge: "notch"
                            endEdge: "tip"
                            accent: btn.urgent ? Theme.red
                                : btn.active ? Theme.green
                                : btn.hovered ? Theme.lavender
                                : Theme.alpha(Theme.mauve, 0.45)
                            fill: btn.urgent ? Theme.alpha(Theme.red, 0.15)
                                : btn.active ? Theme.alpha(Theme.green, 0.18)
                                : btn.hovered ? Theme.alpha(Theme.lavender, 0.10)
                                : "transparent"
                        }

                        Text {
                            anchors.centerIn: parent
                            text: btn.modelData.name
                            color: btn.urgent ? Theme.red : btn.active ? Theme.green : btn.hovered ? Theme.lavender : Theme.mauve
                            font.family: Theme.font
                            font.pixelSize: root.fontSize
                            font.bold: true

                            Behavior on color {
                                ColorAnimation { duration: Theme.animFast }
                            }
                        }

                        MouseArea {
                            id: wsMouse
                            anchors.fill: parent
                            containmentMask: shape
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: Hypr.focusWorkspace(btn.modelData.id)
                        }
                    }
                }
            }
        }
    }
}
