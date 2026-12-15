import QtQuick
import qs.config

// Search box as a chevron notched at both ends (the clock's and the launcher search's shape).
// Esc clears the text, or on an empty field emits escaped(); ^U deletes to the start, ^W clears.
// keyFilter: optional (event) => bool for the owner's own keys (true = handled), tried before typing.
Item {
    id: root

    property real s: 1
    property color accent: Theme.text
    property string placeholder: "Search…"
    property var keyFilter: null
    readonly property alias text: input.text

    readonly property real k: Math.round(height * Theme.slant)
    readonly property real inset: k + Math.round(Theme.pad * 0.6 * s)

    signal escaped

    function focusInput() {
        input.forceActiveFocus();
    }

    function clear() {
        input.clear();
    }

    function _key(e) {
        const ctrl = e.modifiers & Qt.ControlModifier;
        if (e.key === Qt.Key_Escape) {
            if (input.text) input.clear();
            else root.escaped();
        } else if (ctrl && e.key === Qt.Key_U) {
            input.remove(0, input.cursorPosition);
        } else if (ctrl && e.key === Qt.Key_W) {
            input.clear();
        } else {
            return root.keyFilter ? root.keyFilter(e) : false;
        }
        return true;
    }

    implicitHeight: Math.round(30 * s)

    ChevronShape {
        anchors.fill: parent
        accent: input.activeFocus ? root.accent : Theme.alpha(root.accent, 0.5)
        fill: Theme.alpha(Theme.mantle, 0.6)
        bw: Math.max(1, Math.round(Theme.border * root.s))
        k: root.k
        startEdge: "notch"
        endEdge: "notch"
    }

    // A click anywhere on the chevron puts the cursor in the field
    MouseArea {
        anchors.fill: parent
        cursorShape: Qt.IBeamCursor
        onClicked: input.forceActiveFocus()
    }

    Text {
        id: glyph
        x: root.inset
        anchors.verticalCenter: parent.verticalCenter
        text: Icons.search
        color: root.accent
        font.family: Theme.font
        font.pixelSize: Math.round(Theme.fontSize * 1.15 * root.s)
    }

    TextInput {
        id: input
        anchors.left: glyph.right
        anchors.leftMargin: Math.round(10 * root.s)
        anchors.right: parent.right
        anchors.rightMargin: root.inset
        anchors.verticalCenter: parent.verticalCenter
        color: Theme.text
        selectionColor: Theme.alpha(root.accent, 0.4)
        selectedTextColor: Theme.text
        font.family: Theme.font
        font.pixelSize: Math.round(Theme.fontSizeSmall * root.s)
        clip: true

        Keys.onPressed: e => e.accepted = root._key(e)

        Text {
            anchors.verticalCenter: parent.verticalCenter
            visible: input.text === ""
            text: root.placeholder
            color: Theme.overlay0
            font: input.font
        }
    }
}
