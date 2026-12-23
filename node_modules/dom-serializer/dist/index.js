import * as ElementType from "domelementtype";
import { decodeHTMLAttribute, encodeXML, escapeAttribute, escapeText, } from "entities";
import { attributeNames, elementNames } from "./foreign-names.js";
// ── Constants ────────────────────────────────────────────────────────
/** Elements whose text content is never entity-encoded. */
const unencodedElements = new Set("style script xmp iframe noembed noframes plaintext".split(" "));
/** HTML void elements — they cannot have children. */
const voidElements = new Set("area base basefont br col command embed frame hr img input isindex keygen link meta param source track wbr".split(" "));
/** Elements that switch the parser into foreign (XML-like) mode. */
const foreignElements = new Set(["svg", "math"]);
/**
 * Foreign-mode integration points: children of these elements are parsed
 * as HTML again, not as foreign content. Used as one set when the
 * `xmlMode: "foreign"` option leaves the namespace unknown.
 */
const foreignModeIntegrationPoints = new Set("mi mo mn ms mtext annotation-xml foreignObject desc title".split(" "));
/** MathML integration points; `annotation-xml` depends on its `encoding`. */
const mathIntegrationPoints = new Set(["mi", "mo", "mn", "ms", "mtext"]);
/** `encoding` values that make MathML `annotation-xml` an HTML integration point. */
const reHtmlEncoding = /^(?:text\/html|application\/xhtml\+xml)$/i;
// ── Public API ───────────────────────────────────────────────────────
/**
 * Renders a DOM node or an array of DOM nodes to a string.
 *
 * Can be thought of as the equivalent of the `outerHTML` of the passed
 * node(s).
 * @param node Node to be rendered.
 * @param options Changes serialization behavior
 */
export function render(node, options = {}) {
    let nodes = "length" in node ? node : [node];
    /*
     * A lone top-level root contributes only its children, so unwrap it and let
     * the common `$.html()` path skip a frame.
     */
    const first = nodes.length === 1 ? nodes[0] : undefined;
    if (first?.type === ElementType.Root) {
        nodes = first.children;
    }
    if (nodes.length === 0)
        return "";
    /*
     * `xmlMode` is threaded as a separate argument through the internal
     * functions so that foreign-mode transitions (svg/mathml ↔ html) can
     * adjust it without copying the options object on every element.
     */
    const xmlMode = options.xmlMode ?? false;
    return renderChildren(nodes, options, xmlMode);
}
export default render;
/**
 * Render an array of child nodes (skips the single-node wrapping in `render`).
 * @param nodes The child nodes to render.
 * @param options The serialization options.
 * @param mode The XML mode to use.
 */
function renderChildren(nodes, options, mode) {
    let output = "";
    let index = 0;
    // Closing tag of the element that `nodes` are the children of
    let close = "";
    // Unfinished sibling lists are kept on this stack.
    let stack;
    // Whether each `annotation-xml` with several children met so far has an HTML encoding
    let htmlAnnotations;
    while (true) {
        siblings: while (index < nodes.length) {
            const node = nodes[index++];
            switch (node.type) {
                case ElementType.Tag:
                case ElementType.Script:
                case ElementType.Style: {
                    const element = node;
                    let xmlMode = mode;
                    if (typeof xmlMode === "string") {
                        // Correcting MathML names would turn foreignobject into an HTML integration point.
                        if (xmlMode === "foreign") {
                            // Correct lowercase element names back to their canonical mixed-case form
                            element.name = elementNames.get(element.name) ?? element.name;
                        }
                        // Integration points of the current namespace exit foreign mode: their children are HTML
                        const parent = element.parent;
                        if (parent) {
                            if (options.xmlMode === "foreign") {
                                // The option names no namespace, so every integration point counts
                                if (foreignModeIntegrationPoints.has(parent.name)) {
                                    xmlMode = false;
                                }
                            }
                            else if (xmlMode === "foreign") {
                                switch (parent.name) {
                                    case "foreignObject":
                                    case "desc":
                                    case "title": {
                                        xmlMode = false;
                                    }
                                }
                            }
                            else if (mathIntegrationPoints.has(parent.name) &&
                                // `mglyph` and `malignmark` stay MathML there
                                element.name !== "mglyph" &&
                                element.name !== "malignmark") {
                                xmlMode = false;
                            }
                            else if (parent.name === "annotation-xml") {
                                if (element.name === "svg") {
                                    // `svg` enters SVG whatever the encoding
                                    xmlMode = "foreign";
                                }
                                else {
                                    let isHtml = htmlAnnotations?.get(parent);
                                    if (isHtml === undefined) {
                                        isHtml = hasHtmlEncoding(parent.attribs, options);
                                        // Only a parent with several children is asked again
                                        if (parent.children.length > 1) {
                                            htmlAnnotations ??= new Map();
                                            htmlAnnotations.set(parent, isHtml);
                                        }
                                    }
                                    if (isHtml)
                                        xmlMode = false;
                                }
                            }
                        }
                    }
                    if (!xmlMode && foreignElements.has(element.name)) {
                        // Below the option, re-entered content also stays of no namespace
                        xmlMode =
                            element.name === "math" && options.xmlMode !== "foreign"
                                ? "math"
                                : "foreign";
                    }
                    const { name, children } = element;
                    // Cache the void-element check — used for both self-closing and closing-tag logic
                    const isVoid = !xmlMode && voidElements.has(name);
                    let tag = `<${name}${formatAttributes(element.attribs, options, xmlMode)}`;
                    if (children.length === 0 &&
                        (xmlMode
                            ? options.selfClosingTags !== false ||
                                // `</br>` would be parsed as another `<br>`, also in foreign content
                                (xmlMode !== true && name === "br")
                            : options.selfClosingTags && isVoid)) {
                        // XML: `<br/>`, HTML: `<br />`
                        tag += xmlMode ? "/>" : " />";
                    }
                    else {
                        tag += ">";
                        if (children.length === 1 &&
                            children[0].type === ElementType.Text) {
                            // Common `<tag>text</tag>` case: a lone text child cannot descend, so render it directly without a frame.
                            tag += renderText(children[0], options, xmlMode);
                            if (!isVoid)
                                tag += `</${name}>`;
                        }
                        else if (children.length > 0) {
                            const end = isVoid ? "" : `</${name}>`;
                            if (index < nodes.length) {
                                stack = { nodes, index, mode, close, parent: stack };
                                close = end;
                            }
                            else {
                                // Last sibling: nothing to come back to but the closing tags
                                close = end + close;
                            }
                            nodes = children;
                            index = 0;
                            mode = xmlMode;
                        }
                        else if (!isVoid) {
                            tag += `</${name}>`;
                        }
                    }
                    output += tag;
                    continue siblings;
                }
                case ElementType.Root: {
                    if (index < nodes.length) {
                        stack = { nodes, index, mode, close, parent: stack };
                        close = "";
                    }
                    nodes = node.children;
                    index = 0;
                    continue siblings;
                }
                default: {
                    output += renderNode(node, options, mode);
                }
            }
        }
        output += close;
        if (!stack)
            return output;
        ({ nodes, index, mode, close, parent: stack } = stack);
    }
}
function renderNode(node, options, xmlMode) {
    switch (node.type) {
        case ElementType.Directive: {
            return `<${node.data}>`;
        }
        case ElementType.Comment: {
            return `<!--${node.data}-->`;
        }
        case ElementType.CDATA: {
            // eslint-disable-next-line unicorn/better-dom-traversing -- a CDATA node's child is a text node, not an element; `.firstElementChild` would return the wrong node (false positive)
            return `<![CDATA[${node.children[0].data}]]>`;
        }
        case ElementType.Text: {
            return renderText(node, options, xmlMode);
        }
    }
}
function renderText(element, options, xmlMode) {
    const data = element.data || "";
    /*
     * Skip encoding when entities weren't decoded on input, or when
     * inside a raw-text element (script, style, etc.) in HTML mode.
     */
    if ((options.encodeEntities ?? options.decodeEntities) !== false &&
        !(!xmlMode &&
            element.parent &&
            unencodedElements.has(element.parent.name))) {
        // `xmlMode: "foreign"` is truthy
        return (xmlMode || options.encodeEntities !== "utf8" ? encodeXML : escapeText)(data);
    }
    return data;
}
// ── Attribute formatting ─────────────────────────────────────────────
function replaceQuotes(value) {
    return value.replaceAll('"', "&quot;");
}
/**
 * Whether the first `encoding` attribute, its name in any case, makes MathML
 * `annotation-xml` an HTML integration point.
 * @param attributes The attributes of the `annotation-xml` element.
 * @param options Options of the render, which decide how the value is written.
 */
function hasHtmlEncoding(attributes, options) {
    for (const key in attributes) {
        if (!Object.hasOwn(attributes, key) || key.toLowerCase() !== "encoding") {
            continue;
        }
        let value = String(attributes[key]);
        // Written unencoded, the value's character references are decoded by the parser
        if ((options.encodeEntities ?? options.decodeEntities) === false) {
            value = decodeHTMLAttribute(value);
        }
        return (value === "text/html" ||
            value === "application/xhtml+xml" ||
            reHtmlEncoding.test(value));
    }
    return false;
}
/**
 * Serialize an element's attribute map to a string.
 *
 * Returns a string with a leading space before each attribute, or an
 * empty string if there are no attributes. This convention lets the
 * caller unconditionally concatenate the result onto the tag name.
 * @param attributes
 * @param options
 * @param xmlMode
 */
function formatAttributes(attributes, options, xmlMode) {
    if (!attributes)
        return "";
    /*
     * Pick the right encoder:
     *  - Encoding disabled → only escape double-quotes (for valid attributes)
     *  - XML / non-utf8    → full numeric entity encoding (encodeXML)
     *  - HTML + utf8       → minimal escaping (escapeAttribute)
     */
    const encode = (options.encodeEntities ?? options.decodeEntities) === false
        ? replaceQuotes
        : xmlMode || options.encodeEntities !== "utf8"
            ? encodeXML
            : escapeAttribute;
    const isForeign = typeof xmlMode === "string";
    const isShowEmpty = !!(options.emptyAttrs ?? xmlMode);
    let result = "";
    for (const key in attributes) {
        if (!Object.hasOwn(attributes, key))
            continue;
        const value = attributes[key];
        const k = isForeign ? (attributeNames.get(key) ?? key) : key;
        result +=
            !isShowEmpty && (value == null || value === "")
                ? ` ${k}`
                : ` ${k}="${encode(value == null ? "" : String(value))}"`;
    }
    return result;
}
//# sourceMappingURL=index.js.map