/*
 * The script put at the end of a design in its frame - see
 * shared/design.ts for the messages between it and the page.
 *
 * A clear sheet lies over the whole design and takes every click, so a
 * click on a button or a link only picks it, and a turned-off button can
 * be picked too. A double-click opens a box over the text, to retype it.
 * While the design is played as a prototype, the sheet is gone: clicks
 * work, and one on a link asks the page for the next page.
 *
 * Changes by hand show at once. They are then sent to be saved one at a
 * time: each one moves the marks after it (designSource.ts), so the next
 * has to wait until the marks are right again.
 *
 * With a design system (designSystem.ts) there are two files: the page's
 * own, and the system's. Marks with an "s" are places in the system's.
 * A change for everywhere goes to the component's class there, and in the
 * frame to the same rule of the same style.
 *
 * Raw text: no backtick, no "${" and no closing script tag in it.
 * __STAMP__ and the others like it are filled in when it is sent (artifacts.ts).
 */
export const designScript = String.raw`
(function () {

    var own = document.currentScript;
    if (own) own.remove();

    var root = document.documentElement;
    var stamp = "__STAMP__", zoom = 1, locked = false;
    var sheet = null, mark = null, held = null, pen = null;
    var queue = [], saving = false, later = 0;
    var playing = false, links = false, linksLater = 0, extra = null;

    var systemStamp = "__SYSTEM_STAMP__", isSystem = "__IS_SYSTEM__" === "true", savingSystem = false, check = false, still = false;
    var parts = "__PARTS__".split(" ").filter(Boolean);
    var systemStyle = document.querySelector(isSystem ? "style[data-system]" : "style[data-eesha-system]") || (isSystem ? document.querySelector("style") : null);
    var tokens = [];

    var KINDS = { "color": "color", "background-color": "color", "font-size": "text", "border-radius": "corner", "padding-top": "space", "padding-left": "space", "margin-top": "space", "margin-bottom": "space", "gap": "space" };

    // The styles a person can set, and the short forms that set them: what Reset takes away.
    var LOOK = ["color", "background-color", "background-image", "font-size", "font-weight", "text-align", "padding-top", "padding-right", "padding-bottom", "padding-left", "margin-top", "margin-bottom", "gap", "border-radius"];
    var SHORT = ["padding", "margin", "background", "font"];

    function say(message) { parent.postMessage(message, "*"); }

    function layer(style) {
        var one = document.createElement("div");
        one.style.cssText = "all:initial;position:fixed;box-sizing:border-box;z-index:2147483647;" + style;
        root.appendChild(one);
        return one;
    }

    function show(el) {
        if (!el || pen) {
            if (mark) mark.remove();
            mark = null;
            return;
        }
        if (!mark) mark = layer("pointer-events:none;");
        var at = el.getBoundingClientRect();
        mark.style.border = (el === held ? 2 : 1) / zoom + "px solid #7c5cff";
        mark.style.left = at.left + "px";
        mark.style.top = at.top + "px";
        mark.style.width = at.width + "px";
        mark.style.height = at.height + "px";
    }

    function ours(el) { return el === sheet || el === mark || el === pen; }

    function under(event) {
        var all = document.elementsFromPoint(event.clientX, event.clientY);
        for (var i = 0; i < all.length; i++) {
            if (ours(all[i])) continue;
            // In the list of named values, only a value can be picked.
            if (all[i].closest("[data-eesha-list]")) return all[i].closest("[data-eesha-token]") || document.body;
            return all[i] === root ? document.body : all[i];
        }
        return document.body;
    }

    function selectorOf(el) {
        if (el.hasAttribute("data-eesha-token")) return "[data-eesha-token=\"" + el.getAttribute("data-eesha-token") + "\"]";
        var parts = [];
        while (el && el !== root) {
            if (el.id && document.querySelectorAll("#" + CSS.escape(el.id)).length === 1) {
                parts.unshift("#" + CSS.escape(el.id));
                break;
            }
            var tag = el.tagName.toLowerCase();
            var same = el === document.body || !el.parentElement ? [el] : Array.prototype.filter.call(el.parentElement.children, function (one) { return one.tagName === el.tagName; });
            parts.unshift(same.length > 1 ? tag + ":nth-of-type(" + (same.indexOf(el) + 1) + ")" : tag);
            el = el.parentElement;
        }
        return parts.join(" > ");
    }

    // ---- links to other pages

    function pageOf(text) {
        var found = /^(?:\.\/)?([^\/\\?#:]+\.html?)(?:[?#].*)?$/i.exec(text.trim());
        if (!found) return null;
        try { return decodeURIComponent(found[1]); } catch (error) { return found[1]; }
    }

    // Where a click on a part leads: its own link, or that of a part around it. data-go goes before href.
    function linkOf(el) {
        var at = el && el.closest("[data-go],a[href]");
        if (!at || at.tagName === "FORM") return null;
        var said = at.hasAttribute("data-go") ? at.getAttribute("data-go").trim() : at.getAttribute("href");
        var to = said === "back" && at.hasAttribute("data-go") ? "back" : pageOf(said);
        return to ? { to: to, how: at.getAttribute("data-go-with") || "" } : null;
    }

    function spots(all) {
        var found = [];
        document.querySelectorAll("[data-go],a[href]").forEach(function (el) {
            var link = linkOf(el), at = el.getBoundingClientRect();
            var top = Math.max(at.top, 0), left = Math.max(at.left, 0), bottom = Math.min(at.bottom, innerHeight), right = Math.min(at.right, innerWidth);
            if (link && (all || link.to !== "back") && right > left && bottom > top && found.length < 60)
                found.push({ to: link.to, x: left, y: top, width: right - left, height: bottom - top });
        });
        return found;
    }

    function tellLinks() {
        clearTimeout(linksLater);
        if (links) linksLater = setTimeout(function () { say({ eesha: "design.links", links: spots(false) }); }, 60);
    }

    function relink(to, how) {
        if (!held || locked || !held.hasAttribute("data-eesha-at")) return;
        held.removeAttribute("data-go");
        held.removeAttribute("data-go-with");
        // No link, but it is an <a> or lies in a linked part: it has to say so.
        if (!to && linkOf(held)) to = "none";
        if (to) held.setAttribute("data-go", to);
        if (to && to !== "none") held.setAttribute("data-go-with", how);
        queue.push({ el: held, link: { to: to, how: how } });
        tell();
        tellLinks();
        save();
    }

    function go(link) { say({ eesha: "design.go", to: link.to, how: link.how }); }

    // A click on nothing: show where the links are, for a moment.
    function hint() {
        spots(true).forEach(function (at) {
            var one = layer("pointer-events:none;background:#7c5cff33;border:" + 1.5 / zoom + "px solid #7c5cff;border-radius:4px;transition:opacity .3s;");
            one.style.left = at.x + "px";
            one.style.top = at.y + "px";
            one.style.width = at.width + "px";
            one.style.height = at.height + "px";
            setTimeout(function () { one.style.opacity = "0"; }, 350);
            setTimeout(function () { one.remove(); }, 700);
        });
    }

    // On the window, so the design's own scripts come first and can stop a click, as a form check does.
    addEventListener("click", function (event) {
        var el = event.target;
        if (!playing || event.defaultPrevented || !(el instanceof Element)) return;
        var link = linkOf(el), button = el.closest("button,input"), anchor = el.closest("a[href]");
        // A form's own button: the form is sent first, and only when its fields are right.
        if (button && button.form && (button.type === "submit" || button.type === "image")) return;
        if (link) {
            event.preventDefault();
            go(link);
        } else if (anchor) {
            if (anchor.getAttribute("href").charAt(0) !== "#") event.preventDefault();
        } else if (!el.closest("button,input,select,textarea,label,summary,video,audio,[onclick],[role],[tabindex],[contenteditable]"))
            hint();
    });

    addEventListener("submit", function (event) {
        var form = event.target, button = event.submitter || form.querySelector("button:not([type=button]):not([type=reset]),input[type=submit]");
        var done = event.defaultPrevented;
        event.preventDefault();
        if (!playing || done) return;
        var to = form.hasAttribute("data-go") ? form.getAttribute("data-go").trim() : form.getAttribute("action") || "";
        var page = to === "back" ? to : pageOf(to);
        var link = linkOf(button) || (page ? { to: page, how: form.getAttribute("data-go-with") || "" } : null);
        if (link) go(link);
    });

    // ---- what a part looks like now

    var dot = document.createElement("canvas").getContext("2d", { willReadFrequently: true });

    function colour(value) {
        dot.clearRect(0, 0, 1, 1);
        dot.fillStyle = "#000000";
        dot.fillStyle = value;
        dot.fillRect(0, 0, 1, 1);
        var rgba = dot.getImageData(0, 0, 1, 1).data;
        if (!rgba[3]) return "transparent";
        return "#" + [rgba[0], rgba[1], rgba[2]].map(function (one) { return one.toString(16).padStart(2, "0"); }).join("");
    }

    // Exact, with how clear it is.
    function exact(value) {
        colour(value);
        return Array.prototype.join.call(dot.getImageData(0, 0, 1, 1).data, ",");
    }

    // ---- the design system

    function rulesOf(selector) {
        var sheet = systemStyle && systemStyle.sheet;
        return sheet ? Array.prototype.filter.call(sheet.cssRules, function (rule) { return rule.selectorText === selector; }) : [];
    }

    function px(text) {
        var found = /^(-?[\d.]+)(px|rem)$/.exec(text);
        return found ? Math.round(parseFloat(found[1]) * (found[2] === "rem" ? parseFloat(getComputedStyle(root).fontSize) : 1) * 100) / 100 : null;
    }

    function readTokens() {
        var names = [], css = getComputedStyle(root);
        rulesOf(":root").forEach(function (rule) {
            for (var i = 0; i < rule.style.length; i++)
                if (rule.style[i].indexOf("--") === 0 && names.indexOf(rule.style[i]) < 0) names.push(rule.style[i]);
        });
        tokens = [];
        names.forEach(function (name) {
            var value = css.getPropertyValue(name).trim(), size = px(value);
            if (size !== null) {
                var kind = /corner|radius|round/i.test(name) ? "corner" : /space|spacing|gap|pad/i.test(name) ? "space" : /text|font|size/i.test(name) ? "text" : "";
                if (kind && size >= 0 && size < 10000) tokens.push({ name: name, kind: kind, value: size + "px", same: String(size) });
            } else if (CSS.supports("color", value))
                tokens.push({ name: name, kind: "color", value: colour(value), same: exact(value) });
        });
    }

    function tellTokens() {
        if (systemStyle) say({ eesha: "design.system", tokens: tokens.map(function (one) { return { name: one.name, kind: one.kind, value: one.value }; }) });
    }

    // The component a part is: the last of its classes that is one, so a variant goes before what it varies.
    function componentOf(el) {
        return Array.prototype.filter.call(el.classList, function (name) { return parts.indexOf(name) >= 0; }).pop() || "";
    }

    function sharedOf(el) {
        if ((el.getAttribute("data-eesha-at") || "").charAt(0) !== "s") return "";
        var block = el.closest("[data-part]");
        return block ? block.getAttribute("data-part") : "";
    }

    function hasOwn(el) {
        return LOOK.some(function (name) { return el.style.getPropertyValue(name) !== ""; });
    }

    // The named value a style has. When two are the same colour or size, the one the styles name.
    function namedFor(name, css) {
        var now = KINDS[name] === "color" ? exact(css.getPropertyValue(name)) : String(Math.round((parseFloat(css.getPropertyValue(name === "gap" ? "row-gap" : name === "border-radius" ? "border-top-left-radius" : name)) || 0) * 100) / 100);
        var same = tokens.filter(function (one) { return one.kind === KINDS[name] && one.same === now; });
        if (same.length < 2) return same.length ? same[0].name : "";

        var said = "", look = function (style) {
            var text = style.getPropertyValue(name) || style.getPropertyValue(name.split("-")[0]);
            same.forEach(function (one) { if (new RegExp("var\\(\\s*" + one.name + "\\s*[,)]").test(text)) said = one.name; });
        };
        Array.prototype.forEach.call(document.styleSheets, function (sheet) {
            Array.prototype.forEach.call(sheet.cssRules, function (rule) {
                try { if (rule.selectorText && held.matches(rule.selectorText)) look(rule.style); } catch (error) { /* not a selector for matches() */ }
            });
        });
        look(held.style);
        return said || same[0].name;
    }

    function named() {
        var all = {}, css = getComputedStyle(held);
        if (tokens.length) for (var name in KINDS) {
            var one = namedFor(name, css);
            if (one) all[name] = one;
        }
        return all;
    }

    // Colours and sizes that are written out, and are none of the named values.
    function loose() {
        if (!check || !tokens.length) return;
        var found = [], seen = {}, have = {};
        tokens.forEach(function (one) { (have[one.kind] = have[one.kind] || {})[one.same] = true; });

        function read(style, find) {
            for (var i = 0; i < style.length; i++) {
                var name = style[i], value = style.getPropertyValue(name).trim();
                var kind = /^(color|background-color|fill|stroke|border-(top|right|bottom|left)-color)$/.test(name) ? "color" : name === "font-size" ? "text" : /-radius$/.test(name) ? "corner" : /^(padding|margin)-|-gap$/.test(name) ? "space" : "";
                if (!kind || !have[kind] || !value || value.indexOf("var(") >= 0) continue;
                var shown = value, same;
                if (kind === "color") {
                    if (/^(inherit|initial|unset|revert|revert-layer|currentcolor|transparent|none)$/i.test(value) || !CSS.supports("color", value)) continue;
                    same = exact(value);
                    if (same.slice(-2) === ",0") continue;
                    if (same.slice(-4) === ",255") shown = colour(value);
                } else {
                    var size = px(value.split(" ")[0]);
                    // A hairline and a fully round end are no sizes of a system.
                    if (size === null || Math.abs(size) <= 2 || kind === "corner" && size >= 99) continue;
                    same = String(Math.abs(size));
                    shown = size + "px";
                }
                if (have[kind][same]) continue;
                var el = find();
                if (!el || !el.hasAttribute("data-eesha-at")) continue;
                var selector = selectorOf(el), key = selector + "|" + kind + "|" + shown;
                if (!seen[key] && found.length < 100) found.push({ selector: selector, tag: el.tagName, kind: kind, value: shown });
                seen[key] = true;
            }
        }

        function rules(all) {
            Array.prototype.forEach.call(all, function (rule) {
                if (rule.selectorText && rule.selectorText !== ":root") read(rule.style, function () {
                    var plain = rule.selectorText.replace(/::?(before|after|hover|focus|focus-visible|focus-within|active|disabled|checked|placeholder|selection)\b/g, "");
                    try { return document.querySelector(plain); } catch (error) { return null; }
                });
                if (rule.cssRules) rules(rule.cssRules);
            });
        }

        // The system's style counts on its own page, and there the styles for that page alone do not.
        Array.prototype.forEach.call(document.styleSheets, function (sheet) {
            if (sheet.ownerNode !== extra && (sheet.ownerNode === systemStyle) === isSystem) rules(sheet.cssRules);
        });
        document.querySelectorAll("[style][data-eesha-at]").forEach(function (el) {
            if (el.getAttribute("data-eesha-at").charAt(0) !== "s") read(el.style, function () { return el; });
        });
        say({ eesha: "design.loose", loose: found });
    }

    // On the system's own page: every named value, drawn above the components.
    function drawTokens() {
        if (!isSystem || !tokens.length) return;

        function add(to, tag, style, text) {
            var one = document.createElement(tag);
            one.style.cssText = "all:initial;box-sizing:border-box;font-family:system-ui,sans-serif;color:#1c1c21;" + style;
            if (text) one.textContent = text;
            return to.appendChild(one);
        }

        var list = add(root, "section", "display:block;padding:32px;background:#fff;border-bottom:1px solid #e3e3e8;");
        list.setAttribute("data-eesha-list", "");
        root.insertBefore(list, document.body);

        [["color", "Colours"], ["text", "Text sizes"], ["space", "Spaces"], ["corner", "Round corners"]].forEach(function (group) {
            var all = tokens.filter(function (one) { return one.kind === group[0]; });
            if (!all.length) return;
            add(list, "div", "display:block;margin:0 0 12px;font-size:18px;font-weight:600;", group[1]);
            var row = add(list, "div", "display:flex;flex-wrap:wrap;gap:16px;margin:0 0 28px;");
            all.forEach(function (one) {
                var chip = add(row, "div", "display:flex;flex-direction:column;gap:4px;width:128px;"), use = "var(" + one.name + ")";
                chip.setAttribute("data-eesha-token", one.name);
                var box = add(chip, "div", "display:flex;align-items:center;justify-content:center;height:64px;overflow:hidden;border:1px solid #e3e3e8;border-radius:6px;");
                if (one.kind === "color") box.style.background = use;
                if (one.kind === "text") add(box, "span", "line-height:1;font-size:" + use, "Aa");
                if (one.kind === "space") add(box, "div", "height:16px;background:#7c5cff;width:" + use);
                if (one.kind === "corner") add(box, "div", "width:56px;height:40px;border:2px solid #7c5cff;border-radius:" + use);
                var name = one.name.replace(/^--/, "").replace(/^(colou?r|font-size|font|text|size|spacing|space|gap|corner|radius|rounded)-(?=.)/i, "").replace(/[-_]+/g, " ");
                add(chip, "span", "font-size:13px;font-weight:600;", name.charAt(0).toUpperCase() + name.slice(1));
                add(chip, "span", "font-size:12px;color:#6b6b76;", one.value).setAttribute("data-eesha-value", "");
            });
        });
    }

    function renew() {
        readTokens();
        tokens.forEach(function (one) {
            var chip = document.querySelector("[data-eesha-token=\"" + one.name + "\"] [data-eesha-value]");
            if (chip) chip.textContent = one.value;
        });
        tellTokens();
    }

    function revalue(value) {
        var name = held && held.getAttribute("data-eesha-token");
        if (!name || locked) return;
        rulesOf(":root").filter(function (rule) { return rule.style.getPropertyValue(name); }).slice(-1).forEach(function (rule) { rule.style.setProperty(name, value); });
        renew();
        var waiting = queue.filter(function (one) { return one.token === name; })[0];
        if (waiting) waiting.value = value;
        else queue.push({ token: name, value: value });
        show(held);
        clearTimeout(later);
        later = setTimeout(save, 300);
    }

    // Sets styles on the picked part's component. Refused when they would not show on the part itself.
    function restyleAll(set) {
        var name = componentOf(held), sheet = systemStyle && systemStyle.sheet;
        if (!name || !sheet) return;
        var keys = Object.keys(set), now = function () {
            var css = getComputedStyle(held);
            return keys.map(function (key) { return css.getPropertyValue(key); }).join("|");
        };

        var written = held.getAttribute("style");
        var own = keys.some(function (key) { return held.style.getPropertyValue(key) !== ""; });
        keys.forEach(function (key) { held.style.setProperty(key, set[key]); });
        var want = now();
        if (written === null) held.removeAttribute("style");
        else held.setAttribute("style", written);

        var rule = rulesOf("." + name).pop();
        if (!rule) rule = sheet.cssRules[sheet.insertRule("." + name + " {}", sheet.cssRules.length)];
        var before = rule.style.cssText;
        keys.forEach(function (key) { rule.style.setProperty(key, set[key]); });
        if (now() !== want) {
            rule.style.cssText = before;
            say({ eesha: "design.stuck", own: own });
            return tell();
        }

        var waiting = queue.filter(function (one) { return one.part === name; })[0];
        if (waiting) Object.assign(waiting.set, set);
        else queue.push({ part: name, set: set });
        show(held);
        clearTimeout(later);
        later = setTimeout(save, 300);
    }

    function reset() {
        if (!held || locked || !held.hasAttribute("data-eesha-at")) return;
        var el = held;
        LOOK.concat(SHORT).forEach(function (name) { el.style.removeProperty(name); });
        if (!el.getAttribute("style")) el.removeAttribute("style");
        queue = queue.filter(function (one) { return one.el !== el || !one.set; });
        queue.push({ el: el, clear: true });
        show(el);
        save();
    }

    function tell(clicked) {
        if (!held) return;
        var at = held.getBoundingClientRect(), css = getComputedStyle(held);
        var number = function (value) { return Math.round((parseFloat(value) || 0) * 100) / 100; };
        say({
            eesha: "design.picked",
            clicked: clicked === true,
            tag: held.tagName,
            selector: selectorOf(held),
            text: String(held.innerText || held.getAttribute("aria-label") || held.getAttribute("alt") || held.getAttribute("placeholder") || "").slice(0, 400),
            width: at.width,
            height: at.height,
            editable: held.hasAttribute("data-eesha-at"),
            token: held.getAttribute("data-eesha-token"),
            component: componentOf(held),
            shared: sharedOf(held),
            own: hasOwn(held),
            named: named(),
            link: linkOf(held),
            look: {
                "color": colour(css.color),
                "background-color": colour(css.backgroundColor),
                "font-size": number(css.fontSize),
                "font-weight": number(css.fontWeight),
                "text-align": css.textAlign === "center" ? "center" : css.textAlign === "right" || css.textAlign === "end" ? "right" : "left",
                "padding-top": number(css.paddingTop),
                "padding-left": number(css.paddingLeft),
                "margin-top": number(css.marginTop),
                "margin-bottom": number(css.marginBottom),
                "gap": css.display.indexOf("flex") >= 0 || css.display.indexOf("grid") >= 0 ? number(css.rowGap) : null,
                "border-radius": number(css.borderTopLeftRadius)
            }
        });
    }

    // ---- saving changes by hand

    function markOf(node) {
        var before = node.previousSibling;
        return before && before.nodeType === 8 && before.data.indexOf("eesha:") === 0 ? before : null;
    }

    function save() {
        clearTimeout(later);
        while (!saving && queue.length) {
            var one = queue.shift(), message = null, at = "";
            if (one.part) message = { part: one.part, set: one.set };
            else if (one.token) message = { token: one.token, value: one.value };
            else if (one.node) {
                at = (markOf(one.node) || { data: "" }).data.slice(6);
                if (at) message = { text: one.node.nodeValue.trim() };
            } else {
                at = one.el.getAttribute("data-eesha-at");
                if (at) message = { set: one.set, link: one.link, clear: one.clear };
            }
            if (message) {
                savingSystem = !isSystem && (!at || at.charAt(0) === "s");
                if (at) message.at = Number(at.replace("s", ""));
                message.eesha = "design.edit";
                message.system = savingSystem;
                message.stamp = savingSystem ? systemStamp : stamp;
                saving = true;
                say(message);
            }
        }
    }

    // A mark after a saved change, moved with the text it is for. Nothing: it stays.
    function movedMark(mark, said) {
        var shared = mark.charAt(0) === "s", at = Number(shared ? mark.slice(1) : mark);
        return shared === savingSystem && at > said.after ? (shared ? "s" : "") + (at + said.by) : null;
    }

    function saved(said) {
        saving = false;
        if (!said.stamp) {
            queue = [];
            return;
        }
        if (savingSystem) systemStamp = said.stamp;
        else stamp = said.stamp;
        document.querySelectorAll("[data-eesha-at]").forEach(function (el) {
            var to = movedMark(el.getAttribute("data-eesha-at"), said);
            if (to !== null) el.setAttribute("data-eesha-at", to);
        });
        var walk = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT), one;
        while ((one = walk.nextNode())) {
            if (one.data.indexOf("eesha:") !== 0) continue;
            var to = movedMark(one.data.slice(6), said);
            if (to !== null) one.data = "eesha:" + to;
        }
        tell();
        loose();
        save();
    }

    function restyle(set, everywhere) {
        if (!held || locked || !held.hasAttribute("data-eesha-at")) return;
        // A colour under a gradient would not show.
        if (set["background-color"] && getComputedStyle(held).backgroundImage.indexOf("gradient") >= 0) set["background-image"] = "none";
        if (everywhere && componentOf(held)) return restyleAll(set);
        for (var name in set) held.style.setProperty(name, set[name]);
        var waiting = queue.filter(function (one) { return one.el === held && one.set; })[0];
        if (waiting) Object.assign(waiting.set, set);
        else queue.push({ el: held, set: set });
        show(held);
        // A colour being dragged sends many: one save, a moment after the last.
        clearTimeout(later);
        later = setTimeout(save, 300);
    }

    // ---- retyping a text in place

    function textAt(event) {
        var isOne = function (node) { return node && node.nodeType === 3 && node.nodeValue.trim() && held.contains(node) && markOf(node); };
        sheet.style.pointerEvents = "none";
        var found = document.caretPositionFromPoint ? (document.caretPositionFromPoint(event.clientX, event.clientY) || {}).offsetNode
            : (document.caretRangeFromPoint(event.clientX, event.clientY) || {}).startContainer;
        sheet.style.pointerEvents = "auto";
        return isOne(found) ? found : Array.prototype.filter.call(held.childNodes, isOne)[0];
    }

    function behind(el) {
        for (; el; el = el.parentElement) {
            var one = colour(getComputedStyle(el).backgroundColor);
            if (one !== "transparent") return one;
        }
        return "#ffffff";
    }

    function retype(node) {
        var el = node.parentElement, css = getComputedStyle(el), whole = node.nodeValue;
        var keeps = css.whiteSpace.indexOf("pre") === 0;
        var lead = /^\s*/.exec(whole)[0], trail = /\s*$/.exec(whole)[0];
        var old = keeps ? whole.trim() : whole.trim().replace(/[ \t\r\n]+/g, " ");
        var range = document.createRange(), done = false;

        range.selectNodeContents(node);
        show(null);
        pen = layer("cursor:text;pointer-events:auto;outline:2px solid #7c5cff;outline-offset:3px;");

        ["font", "letterSpacing", "textTransform", "color", "lineHeight", "textAlign", "direction", "wordSpacing"].forEach(function (name) { pen.style[name] = css[name]; });
        pen.style.background = behind(el);
        pen.contentEditable = "plaintext-only";
        pen.textContent = old;

        function place() {
            var at = range.getBoundingClientRect(), oneLine = range.getClientRects().length < 2;
            pen.style.left = at.left + "px";
            pen.style.top = at.top + "px";
            pen.style.minWidth = Math.max(at.width, 8) + "px";
            pen.style.whiteSpace = oneLine && !keeps ? "pre" : "pre-wrap";
            pen.style.width = oneLine ? "auto" : at.width + "px";
        }

        function typed() {
            var text = old.indexOf("\u00a0") < 0 ? pen.textContent.replace(/\u00a0/g, " ") : pen.textContent;
            return keeps ? text.trim() : text.trim().replace(/[ \t\r\n]+/g, " ");
        }

        function end(keep) {
            if (done) return;
            done = true;
            var text = typed(), changed = keep && text && text !== old;
            node.nodeValue = changed ? lead + text + trail : whole;
            pen.remove();
            pen = null;
            show(held);
            if (changed) {
                queue.push({ node: node });
                save();
            }
        }

        pen.addEventListener("input", function () {
            node.nodeValue = lead + (typed() || " ") + trail;
            range.selectNodeContents(node);
            place();
        });
        pen.addEventListener("blur", function () { end(true); });
        pen.addEventListener("keydown", function (event) {
            event.stopPropagation();
            if (event.key === "Escape" || event.key === "Enter" && !(keeps && event.shiftKey)) {
                event.preventDefault();
                end(event.key === "Enter");
            }
        });

        place();
        pen.focus();
        getSelection().selectAllChildren(pen);
    }

    // ---- the sheet

    function wheel(event) {
        if (event.ctrlKey) {
            event.preventDefault();
            say({ eesha: "design.wheel", by: event.deltaY });
            return;
        }
        var el = under(event);
        while (el && el !== root && el !== document.body) {
            var before = el.scrollTop;
            el.scrollTop += event.deltaY;
            if (el.scrollTop !== before) {
                event.preventDefault();
                return;
            }
            el = el.parentElement;
        }
    }

    function pick(el, clicked) {
        held = el;
        show(held);
        tell(clicked);
    }

    function play(on) {
        playing = on;
        if (on === !sheet) return;
        if (on) {
            sheet.remove();
            sheet = null;
            return;
        }
        sheet = layer("inset:0;cursor:default;");
        sheet.addEventListener("mousemove", function (event) { if (!held && !still) show(under(event)); });
        sheet.addEventListener("mouseleave", function () { if (!held) show(null); });
        sheet.addEventListener("wheel", wheel, { passive: false });
        sheet.addEventListener("click", function (event) {
            event.stopPropagation();
            if (!still) pick(under(event), true);
        });
        sheet.addEventListener("dblclick", function (event) {
            event.stopPropagation();
            if (locked || !held) return;
            var node = textAt(event);
            if (node) {
                say({ eesha: "design.typing" });
                retype(node);
            }
            else if (held.innerText && held.innerText.trim()) say({ eesha: "design.fixed" });
        });
    }

    addEventListener("message", function (event) {
        var said = event.data;
        if (event.source !== parent || !said) return;

        if (said.eesha === "design.saved") return saved(said);
        if (said.eesha === "design.style") return restyle(said.set, said.everywhere === true);
        if (said.eesha === "design.value") return revalue(said.value);
        if (said.eesha === "design.reset") return reset();
        if (said.eesha === "design.pick") {
            var asked = null;
            try { asked = document.querySelector(said.selector); } catch (error) { /* not a selector here */ }
            if (asked) {
                asked.scrollIntoView({ block: "center", behavior: "instant" });
                pick(asked, true);
            }
            return;
        }
        if (said.eesha === "design.link") return relink(said.to, said.how);
        if (said.eesha === "design.drop") {
            held = null;
            return show(null);
        }
        if (said.eesha === "design.up") return held && held !== document.body && held.parentElement ? pick(held.parentElement) : undefined;
        if (said.eesha !== "design.state") return;

        zoom = said.zoom || 1;
        locked = said.locked === true;
        links = said.links === true;
        check = said.check === true;
        still = said.still === true;
        play(said.playing === true);

        if (!extra) extra = root.appendChild(document.createElement("style"));
        extra.textContent = (playing ? "[data-go]:not([data-go=none]){cursor:pointer}" : "*,*::before,*::after{transition:none!important}") + (said.touch ? "*{scrollbar-width:none!important}" : "");
        loose();

        if (said.scroll) scrollTo({ left: said.scroll.x, top: said.scroll.y, behavior: "instant" });

        if (said.select) {
            var again = null;
            try { again = document.querySelector(said.select); } catch (error) { /* not a selector here */ }
            if (again) return pick(again);
            say({ eesha: "design.gone" });
        }

        show(held);
        tellLinks();
    });

    addEventListener("scroll", function (event) {
        if (event.target === document) say({ eesha: "design.scroll", x: scrollX, y: scrollY });
        show(held);
        tellLinks();
    }, true);

    function moved() {
        if (held) show(held);
        tellLinks();
    }

    addEventListener("resize", moved);
    new ResizeObserver(moved).observe(root);
    if (document.body) new ResizeObserver(moved).observe(document.body);

    readTokens();
    drawTokens();
    say({ eesha: "design.ready", undo: Number("__UNDO__"), system: Number("__SYSTEM_UNDO__") });
    tellTokens();
})();
`;
