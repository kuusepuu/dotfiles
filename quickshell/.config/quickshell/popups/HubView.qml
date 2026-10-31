import QtQuick
import qs.config
import qs.services
import qs.widgets
import "../lib/format.mjs" as Format

// Hub controls + tracked time: today, or the last 7 days
Column {
    id: root

    property real s: 1
    property color accent: Theme.teal
    property string tab: "today"            // today · week
    readonly property real w: Math.round(300 * s)

    spacing: Math.round(8 * s)

    // ── Header: status + power ─────────────────────────────────────────────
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

    // ── Today | Week ───────────────────────────────────────────────────────
    Column {
        visible: Hub.on
        spacing: root.spacing

        Rule {}

        Row {
            spacing: Math.round(6 * root.s)

            Repeater {
                model: [["today", "Today"], ["week", "Week"]]

                IconButton {
                    required property var modelData
                    s: root.s
                    size: Theme.fontSizeSmall
                    text: modelData[1]
                    accent: root.tab === modelData[0] ? root.accent : Theme.subtext0
                    active: root.tab === modelData[0]
                    onClicked: root.tab = modelData[0]
                }
            }
        }
    }

    // ── Today ──────────────────────────────────────────────────────────────
    Column {
        visible: Hub.on && root.tab === "today"
        spacing: root.spacing

        Heading {
            title: "Today"
            value: Format.formatDuration(Hub.todayTotal)
        }

        Repeater {
            model: Hub.apps.slice(0, 6)
            Usage { color: root.accent; max: Hub.apps[0]?.secs ?? 1 }
        }

        Label {
            visible: Hub.apps.length === 0
            s: root.s
            size: Theme.fontSizeSmall
            text: "Nothing yet."
            color: Theme.subtext0
        }

        Heading {
            visible: Hub.domains.length > 0
            title: "Sites"
        }

        Repeater {
            model: Hub.domains.slice(0, 5)
            Usage { color: Theme.sapphire; max: Hub.domains[0]?.secs ?? 1 }
        }
    }

    // ── Week: the last 7 days, today last ──────────────────────────────────
    Column {
        id: weekView

        readonly property real dayMax: Math.max(1, ...Hub.weekDays.map(d => d.secs))

        visible: Hub.on && root.tab === "week"
        spacing: root.spacing

        Heading {
            title: "Last 7 days"
            value: Format.formatDuration(Hub.weekTotal)
        }

        Repeater {
            model: Hub.weekDays
            Usage { color: Theme.lavender; max: weekView.dayMax }
        }

        Heading {
            visible: Hub.weekApps.length > 0
            title: "Apps"
        }

        Repeater {
            model: Hub.weekApps.slice(0, 6)
            Usage { color: root.accent; max: Hub.weekApps[0]?.secs ?? 1 }
        }

        Heading {
            visible: Hub.weekDomains.length > 0
            title: "Sites"
        }

        Repeater {
            model: Hub.weekDomains.slice(0, 5)
            Usage { color: Theme.sapphire; max: Hub.weekDomains[0]?.secs ?? 1 }
        }
    }

    // ── Footer ─────────────────────────────────────────────────────────────
    Rule {}

    Row {
        spacing: Math.round(6 * root.s)

        IconButton {
            s: root.s
            size: Theme.fontSizeSmall
            text: `${Icons.reboot}  Restart`
            accent: Theme.subtext0
            onClicked: Hub.restart()
        }
    }

    component Rule: Rectangle {
        width: root.w
        height: 1
        color: Theme.surface1
    }

    component Heading: Item {
        property string title
        property string value

        width: root.w
        height: headingLabel.implicitHeight

        Label {
            id: headingLabel
            s: root.s
            text: parent.title
            color: root.accent
            font.bold: true
        }

        Label {
            anchors.right: parent.right
            s: root.s
            text: parent.value
            font.bold: true
        }
    }

    // name ······ duration, over a bar scaled to the top entry
    component Usage: Column {
        id: usage

        required property var modelData
        property real max: 1
        property color color: root.accent

        width: root.w
        spacing: Math.round(3 * root.s)

        Item {
            width: parent.width
            height: nameLabel.implicitHeight

            Label {
                id: nameLabel
                width: parent.width - durLabel.implicitWidth - Math.round(8 * root.s)
                s: root.s
                size: Theme.fontSizeSmall
                elide: Text.ElideRight
                text: usage.modelData.name
            }

            Label {
                id: durLabel
                anchors.right: parent.right
                s: root.s
                size: Theme.fontSizeSmall
                text: Format.formatDuration(usage.modelData.secs)
                color: Theme.subtext0
            }
        }

        Rectangle {
            width: parent.width
            height: Math.max(2, Math.round(4 * root.s))
            radius: height / 2
            color: Theme.surface0

            Rectangle {
                width: parent.width * Math.min(1, usage.modelData.secs / Math.max(1, usage.max))
                height: parent.height
                radius: parent.radius
                color: usage.color
            }
        }
    }
}
