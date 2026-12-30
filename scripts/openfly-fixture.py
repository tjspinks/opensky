"""Draw real GTK controls on a disposable Sway display. Emit geometry, never pixels."""
import json
import sys

import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, GLib, Gdk

stock = "--stock" in sys.argv
window = Gtk.Dialog() if stock else Gtk.Window()
window.set_title("Opensky pointing fixture")
window.fullscreen()
if stock:
    heading = Gtk.Label()
    window.get_content_area().add(heading)
else:
    canvas = Gtk.Fixed()
    window.add(canvas)
css = Gtk.CssProvider()
css.load_from_data(b"""
window { background: #eeeeee; }
button { font: bold 22px 'DejaVu Sans'; background: #234685; color: white;
         border: none; box-shadow: none; text-shadow: none; transition: none; }
button.light { background: white; color: #202020; }
button.small { font-size: 14px; }
label.heading { font: 24px 'DejaVu Sans'; color: #222222; }
""")
if not stock:
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), css, 800)
window.show_all()
stock_buttons = []


def send(buttons):
    boxes = []
    for button in buttons:
        rect = button.get_allocation()
        x, y = button.translate_coordinates(window, 0, 0)
        boxes.append([x, y, rect.width, rect.height])
    print(json.dumps(dict(size=window.get_size(), boxes=boxes)), flush=True)
    return False


def draw(source, condition):
    line = sys.stdin.readline()
    if not line:
        Gtk.main_quit()
        return False
    spec = json.loads(line)
    if stock:
        heading.set_text(spec["heading"])
        for button in stock_buttons:
            button.destroy()
        stock_buttons[:] = [window.add_button(text, i) for i, text in enumerate(spec["controls"])]
        buttons = stock_buttons
    else:
        buttons = styled_buttons(spec)
    window.show_all()
    if spec.get("flash"):
        def painted(clock):
            clock.disconnect(handler)
            send(buttons)
            GLib.timeout_add(350, restore)

        def restore():
            buttons[0].set_label("Ready")
            return False

        handler = window.get_frame_clock().connect("after-paint", painted)
    else:
        GLib.timeout_add(200, send, buttons)
    return True


def styled_buttons(spec):
    for child in canvas.get_children():
        child.destroy()
    heading = Gtk.Label(label=spec["heading"])
    heading.get_style_context().add_class("heading")
    canvas.put(heading, 36, 32)
    buttons = []
    for text, x, y, style in spec["controls"]:
        button = Gtk.Button(label=text)
        button.get_style_context().add_class(style)
        button.set_size_request(240, 62)
        canvas.put(button, x, y)
        buttons.append(button)
    return buttons


GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, draw)
Gtk.main()
