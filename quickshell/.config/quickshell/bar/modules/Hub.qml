import QtQuick
import qs.config
import qs.services
import qs.popups
import "../../lib/format.mjs" as Format
import ".."

// Hub state + today's tracked time · left click: popup · right click: turn the hub on/off
Chevron {
    id: root

    side: "left"
    priority: 3
    accent: Hub.status === "error" ? Theme.red : Hub.on ? Theme.teal : Theme.overlay1
    parts: [[Icons.hub, Hub.on ? Format.formatDuration(Hub.todayTotal) : Hub.status === "starting" ? "…" : ""]]

    onClicked: b => {
        if (b === Qt.RightButton) Hub.toggle();
        else popup.toggle();
    }

    BarPopup {
        id: popup
        target: root
        wantsKeyboard: true             // the search box

        HubView {
            s: root.s
            accent: Theme.teal
            open: popup.open
            onCloseRequested: popup.open = false
        }
    }
}
