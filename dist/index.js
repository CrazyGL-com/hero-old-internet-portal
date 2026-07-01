import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import * as React from 'react';
import CrazyGLWrapper, { useContent, useHeroAnimationFrame, useHeroReady, } from '@crazygl/core';
import metadata from './metadata.json';
import './style.css';
/* ─────────────────────────────────────────────────────────────────────────
   Old Internet Portal — surreal CSS-3D old-web desktop.

   Concept
     A composed retro tribute: floating Windows 98 / classic Mac OS panels
     drift in 3D space over a dotted retro wallpaper. A pixel-art arrow
     cursor leaves a fading trail behind the live pointer. The user's
     heading copy sits IN FRONT of all windows.

   Coordinate spaces
     heroPct    — % offsets relative to the hero's bounding box, centred.
                  windowXY in metadata are heroPct units: -50..+50 spans
                  the full hero width/height.
     heroPx     — pixel offsets from the hero centre. The rAF loop converts
                  heroPct → heroPx for the translate3d() call so drag (which
                  is naturally in heroPx) composes additively with the prop
                  position. Stored in `windowOffsetPxRef` per window.
     z-world    — CSS pixels along Z (translate3d _, _, Zpx).
     trail-px   — Canvas2D coords, origin top-left of the hero. Matches
                  pointer.px / pointer.py from usePointerTracking.
     input      — runtime.input.x/y in [0..1] (top-left origin). Drives
                  parallax. Y FLIPS to map "cursor moves up" → "scene
                  tilts down toward viewer" the natural way.

   Window sizing — RELATIVE to hero
     window{N}Width and window{N}Height are FRACTIONS of min(heroW, heroH).
     Range 0.1..0.5, step 0.005. Rendered pixel size is recomputed every
     frame from the live hero bounding box, so the hero stays proportional
     across desktop / tablet / mobile breakpoints.

   Drag-from-anywhere
     Pointerdown on the entire window root primes a candidate drag. Move
     more than 6px (DRAG_THRESHOLD) → it becomes a drag. Release before
     reaching the threshold → fires the per-window click handler (if any).
     setPointerCapture keeps the drag alive if the pointer leaves the hero.

     Persistence: once dragged, the window's pixel offset is "owned" by the
     ref (offRef.dragged = true). The rAF loop will NOT clobber it from the
     prop on subsequent frames, so the window stays where the user dropped
     it. Only an explicit prop change (from the customizer) re-syncs the
     position — see the propAnchorRef logic that compares prop values
     against a remembered anchor and resets `dragged` when they change.

   Cursor system
     Master toggle: `customCursor` (default true).
       ON  — the system cursor is hidden over the hero stage
             (`cursor: none` on the stage + the cascading CSS rule
             gated by `data-custom-cursor="1"`) and a custom OS-style
             pointer sprite is drawn on a top-layer canvas. The sprite
             IS the pointer.
       OFF — the stage drops `cursor: none`, the descendant cursor
             override is inert, and the cursor canvas is left blank
             (no sprite, no trail). The browser's default pointer
             returns everywhere inside the hero.

     The arrow / hand sprite adapts to `windowStyle`:
       win95          — classic black-outline / white-fill pixel art
       winxp          — anti-aliased SVG with Luna-style gradient
       macos-classic  — Mac OS 9 black fill with a 1px white outline

     Hover-aware cursor: while the pointer is over a CLICKABLE window,
     the drawn sprite swaps to an OS-appropriate pointing-finger hand.

     `showCursorTrail` (default true, only meaningful while
     `customCursor` is on) toggles the fading historical trail behind
     the live cursor. When off, only the live cursor sprite is drawn —
     no per-frame trail samples are emitted, and the ring buffer is
     drained so future re-enables don't show ghost samples.

   Image-mode sway
     Image-mode windows sway horizontally with a subtle sin-driven offset
     (~4px amplitude, ~3.2s period), phase-shifted per slot so they don't
     all sway in sync. Reduced motion freezes the sway to 0.
   ───────────────────────────────────────────────────────────────────────── */
const DRAG_THRESHOLD = 6; // px in client space before pointerdown becomes a drag
const DECORATION_ICONS = [
    { id: 'folder', label: 'work' },
    { id: 'globe', label: 'web' },
    { id: 'disk', label: 'archive' },
    { id: 'mail', label: 'inbox' },
    { id: 'paint', label: 'paint' },
    { id: 'text', label: 'readme' },
    { id: 'trash', label: 'trash' },
    { id: 'cd', label: 'media' },
    { id: 'folder', label: 'fonts' },
];
function buildPixelSprite(grid, scale, outline, fill, hotX, hotY) {
    if (typeof document === 'undefined')
        return null;
    const gw = (grid[0] ?? '').length;
    const gh = grid.length;
    const cv = document.createElement('canvas');
    cv.width = gw * scale;
    cv.height = gh * scale;
    const ctx = cv.getContext('2d');
    if (!ctx)
        return null;
    ctx.imageSmoothingEnabled = false;
    for (let y = 0; y < gh; y++) {
        const row = grid[y] ?? '';
        for (let x = 0; x < gw; x++) {
            const c = row[x];
            if (c === '#') {
                ctx.fillStyle = outline;
                ctx.fillRect(x * scale, y * scale, scale, scale);
            }
            else if (c === 'o') {
                ctx.fillStyle = fill;
                ctx.fillRect(x * scale, y * scale, scale, scale);
            }
        }
    }
    return { canvas: cv, w: cv.width, h: cv.height, hotX: hotX * scale, hotY: hotY * scale };
}
/* SVG-to-canvas synchronous rasteriser using Path2D — avoids the async
   round-trip of <img>.src=dataURL by drawing the path directly. */
function buildSvgArrowWinXP(scale) {
    if (typeof document === 'undefined')
        return null;
    // 24×24 logical canvas, drawn with sub-pixel anti-aliasing.
    const W = 22, H = 28;
    const cv = document.createElement('canvas');
    cv.width = W * scale;
    cv.height = H * scale;
    const ctx = cv.getContext('2d');
    if (!ctx)
        return null;
    ctx.scale(scale, scale);
    ctx.imageSmoothingEnabled = true;
    // Arrow polygon — classic Aero / Luna arrow shape (slight curve to the
    // right edge, tail tucks under).
    const arrow = new Path2D();
    arrow.moveTo(1.5, 1.5);
    arrow.lineTo(1.5, 20);
    arrow.lineTo(6.0, 16.0);
    arrow.lineTo(8.8, 22.6);
    arrow.lineTo(11.5, 21.5);
    arrow.lineTo(8.7, 14.9);
    arrow.lineTo(14.5, 14.4);
    arrow.closePath();
    // Outer black outline.
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#0b0b0b';
    ctx.stroke(arrow);
    // Inner gradient fill — soft top-light gloss.
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.45, '#dadada');
    grad.addColorStop(1, '#9b9b9b');
    ctx.fillStyle = grad;
    ctx.fill(arrow);
    // Thin highlight along the left edge.
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(2.3, 2.6);
    ctx.lineTo(2.3, 17.5);
    ctx.stroke();
    return { canvas: cv, w: cv.width, h: cv.height, hotX: 1.5 * scale, hotY: 1.5 * scale };
}
function buildSvgHandWinXP(scale) {
    if (typeof document === 'undefined')
        return null;
    // 24×28 logical canvas. Drawn with anti-aliasing so it matches the
    // XP / Luna aesthetic. Hotspot at fingertip (10, 1).
    const W = 24, H = 28;
    const cv = document.createElement('canvas');
    cv.width = W * scale;
    cv.height = H * scale;
    const ctx = cv.getContext('2d');
    if (!ctx)
        return null;
    ctx.scale(scale, scale);
    ctx.imageSmoothingEnabled = true;
    // Pointing-finger hand outline. Trace from the fingertip clockwise:
    // up the right side of the index, around the top of three curled
    // fingers, down the right side of the palm, across the wrist, up
    // the left side past the thumb, and back to the fingertip.
    const hand = new Path2D();
    // Index finger — straight up
    hand.moveTo(10, 1);
    hand.bezierCurveTo(11.6, 1, 12, 1.6, 12, 3);
    hand.lineTo(12, 11);
    // Top of middle finger (curled, just peeking past the index)
    hand.bezierCurveTo(12, 10, 13, 9.5, 14, 9.5);
    hand.bezierCurveTo(15, 9.5, 15.5, 10, 15.5, 11);
    hand.lineTo(15.5, 12.5);
    // Top of ring finger
    hand.bezierCurveTo(15.5, 11.5, 16.5, 11, 17.5, 11);
    hand.bezierCurveTo(18.5, 11, 19, 11.5, 19, 12.5);
    hand.lineTo(19, 14);
    // Top of pinky
    hand.bezierCurveTo(19, 13, 20, 12.5, 20.5, 12.5);
    hand.bezierCurveTo(21.5, 12.5, 22, 13, 22, 14);
    // Down the right side of the palm
    hand.lineTo(22, 21);
    hand.bezierCurveTo(22, 24, 20.5, 26.5, 17, 26.5);
    // Wrist bottom
    hand.lineTo(8.5, 26.5);
    hand.bezierCurveTo(5.5, 26.5, 4, 24, 4, 21);
    // Up the left side, around the thumb
    hand.lineTo(4, 17);
    hand.bezierCurveTo(4, 14, 6, 13, 7, 14);
    hand.lineTo(8, 15);
    hand.lineTo(8, 3);
    // Top of index back to start
    hand.bezierCurveTo(8, 1.6, 8.4, 1, 10, 1);
    hand.closePath();
    // Outer black outline.
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#0b0b0b';
    ctx.stroke(hand);
    // Inner gradient fill — soft top-light gloss matching the XP arrow.
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.45, '#dadada');
    grad.addColorStop(1, '#9b9b9b');
    ctx.fillStyle = grad;
    ctx.fill(hand);
    // Thin highlight along the index finger left edge.
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(8.6, 3);
    ctx.lineTo(8.6, 13);
    ctx.stroke();
    return { canvas: cv, w: cv.width, h: cv.height, hotX: 10 * scale, hotY: 1 * scale };
}
/* ── Pixel grids ───────────────────────────────────────────────────── */
/* Win95 arrow — classic 12×17 black-outline / white-fill pointer.
   '#' = outline pixel, 'o' = white fill pixel, '.' = transparent. */
const WIN95_ARROW = [
    '#...........',
    '##..........',
    '#o#.........',
    '#oo#........',
    '#ooo#.......',
    '#oooo#......',
    '#ooooo#.....',
    '#oooooo#....',
    '#ooooooo#...',
    '#oooooooo#..',
    '#ooooooooo#.',
    '#oooooo#####',
    '#ooo#o#.....',
    '#oo##o#.....',
    '#o#..#o#....',
    '##...#o#....',
    '.....##.....',
];
/* Win95 / Web-era pointing finger.
   16 wide × 20 tall. '#' = black outline, 'o' = white fill, '.' = transparent.
   Index finger up at top, three middle fingers curled (visible knuckles
   right of index), thumb extends out to the LEFT of the wrist. Hotspot
   is the fingertip top-centre at grid (5, 0). */
const WIN95_HAND = [
    '.....##.........',
    '....#oo#........',
    '....#oo#........',
    '....#oo#........',
    '....#oo#........',
    '....#oo#........',
    '....#oo###......',
    '....#oo#oo##....',
    '....#oo#oo#oo#..',
    '##..#oo#oo#oo#o#',
    '#oo##oo#oo#oo#o#',
    '#oooooooooooooo#',
    '.#oooooooooooo#.',
    '.#oooooooooooo#.',
    '..#oooooooooo#..',
    '..#oooooooooo#..',
    '...#oooooooo#...',
    '...#oooooooo#...',
    '....########....',
    '................',
];
/* Mac OS Classic (System 7-9) arrow — black-filled with a 1px white
   outline AROUND the black. '#' = black fill, 'o' = white outline. We
   render the white halo first by drawing the same grid with swapped
   roles, but a simpler trick: the grid encodes both layers directly. */
const MAC_CLASSIC_ARROW = [
    'oo..........',
    'o#o.........',
    'o##o........',
    'o###o.......',
    'o####o......',
    'o#####o.....',
    'o######o....',
    'o#######o...',
    'o########o..',
    'o#########o.',
    'o##########o',
    'o#####ooooo.',
    'o##o##o.....',
    'o#o.o##o....',
    'oo..o##o....',
    'o....o##o...',
    '.....o##o...',
    '......oo....',
];
/* Mac OS Classic pointing-hand cursor — Mac OS 9 era. Black fill ('#')
   with a 1px white outline ('o') around it. Five-fingered hand: index
   finger up at top, three middle fingers curled with visible knuckles,
   thumb folded against the palm on the left. 16 wide × 20 tall.
   Hotspot at fingertip (5, 0). */
const MAC_CLASSIC_HAND = [
    '.....oo.........',
    '....o##o........',
    '....o##o........',
    '....o##o........',
    '....o##o........',
    '....o##ooo......',
    '....o##o##oo....',
    '....o##o##o##o..',
    '.oo.o##o##o##o#o',
    'o##oo##o##o##o#o',
    'o###o##o##o##o#o',
    'o##############o',
    '.o############o.',
    '.o############o.',
    '..o##########o..',
    '..o##########o..',
    '...o########o...',
    '...o########o...',
    '....oooooooo....',
    '................',
];
/* Skill pattern: button → URL or callback. Function takes precedence over
   URL; both falsy → no-op. */
function makeClickHandler(prop) {
    return (e) => {
        if (typeof prop === 'function') {
            e.preventDefault();
            prop(e);
            return;
        }
        if (typeof prop === 'string' && prop.length > 0) {
            e.preventDefault();
            if (typeof window !== 'undefined')
                window.location.href = prop;
            return;
        }
        // undefined / empty → no-op
    };
}
function hasClickHandler(prop) {
    return (typeof prop === 'function') || (typeof prop === 'string' && prop.length > 0);
}
function PortalHero(props) {
    const { size, input, pointer, reducedMotion, rootRef, 
    // Chrome
    windowStyle = 'win95', 
    // Window 1
    window1Mode = 'image', window1Label = 'readme.txt', window1Image = 'https://crazygl.com/samples/screenshot-dashboard-light.avif', window1Text = '', window1Color = '#0a3a8c', window1X = -32, window1Y = -22, window1Z = -120, window1RotX = 6, window1RotY = 8, window1Width = 0.48, window1Height = 0.33, onWindow1Click, 
    // Window 2
    window2Mode = 'image', window2Label = 'portfolio.html', window2Image = 'https://crazygl.com/samples/nature3.avif', window2Text = '', window2Color = '#a73a8c', window2X = 30, window2Y = -28, window2Z = -40, window2RotX = -3, window2RotY = -10, window2Width = 0.42, window2Height = 0.30, onWindow2Click, 
    // Window 3
    window3Mode = 'decoration', window3Label = 'icons.fld', window3Image = '', window3Text = '', window3Color = '#1e6f3e', window3X = -34, window3Y = 26, window3Z = 60, window3RotX = -8, window3RotY = 14, window3Width = 0.33, window3Height = 0.30, onWindow3Click, 
    // Window 4
    window4Mode = 'text', window4Label = 'notepad - manifesto', window4Image = '', window4Text = '', window4Color = '#b35a1c', window4X = 32, window4Y = 24, window4Z = 110, window4RotX = 4, window4RotY = -16, window4Width = 0.36, window4Height = 0.27, onWindow4Click, 
    // Window 5
    window5Mode = 'hidden', window5Label = 'scratch.bmp', window5Image = '', window5Text = '', window5Color = '#454545', window5X = -10, window5Y = -36, window5Z = -200, window5RotX = 2, window5RotY = 4, window5Width = 0.27, window5Height = 0.21, onWindow5Click, 
    // Window 6
    window6Mode = 'hidden', window6Label = 'guestbook', window6Image = '', window6Text = '', window6Color = '#0a8c8c', window6X = 12, window6Y = 34, window6Z = -250, window6RotX = -6, window6RotY = -8, window6Width = 0.30, window6Height = 0.24, onWindow6Click, 
    // Cursor.
    //   customCursor       — master toggle. ON: hide the system cursor
    //                        across the hero stage and draw the OS-style
    //                        sprite (+ optional trail) on the canvas.
    //                        OFF: keep the system cursor visible and
    //                        render NOTHING on the cursor canvas.
    //   showCursorTrail    — sub-toggle, only meaningful when
    //                        customCursor is ON. Gates the historical
    //                        fading trail behind the live cursor sprite.
    customCursor = true, showCursorTrail = true, cursorTrailLength = 18, cursorTrailFadeSpeed = 3.0, cursorTrailColor = '#1c1c1c', 
    // Wallpaper
    wallpaperColor = '#e9dcc1', dotColor = '#9b8a6a', dotSize = 1.6, dotSpacing = 22, vignetteStrength = 0.35, transparentBackground = false, 
    // Motion
    parallaxStrength = 0.5, perspectiveDistance = 1400, ambientFloat = 0.3, } = props;
    const content = useContent(props);
    useHeroReady(props);
    // Per-window click prop. ONE prop per window — either a string URL
    // (set from customizer or code) or a function callback (code only).
    // Passed straight to makeClickHandler, which dispatches by typeof.
    const slots = React.useMemo(() => ([
        { mode: window1Mode, label: window1Label, image: window1Image, text: window1Text, color: window1Color, x: window1X, y: window1Y, z: window1Z, rotX: window1RotX, rotY: window1RotY, widthFrac: window1Width, heightFrac: window1Height, urlOrFn: onWindow1Click },
        { mode: window2Mode, label: window2Label, image: window2Image, text: window2Text, color: window2Color, x: window2X, y: window2Y, z: window2Z, rotX: window2RotX, rotY: window2RotY, widthFrac: window2Width, heightFrac: window2Height, urlOrFn: onWindow2Click },
        { mode: window3Mode, label: window3Label, image: window3Image, text: window3Text, color: window3Color, x: window3X, y: window3Y, z: window3Z, rotX: window3RotX, rotY: window3RotY, widthFrac: window3Width, heightFrac: window3Height, urlOrFn: onWindow3Click },
        { mode: window4Mode, label: window4Label, image: window4Image, text: window4Text, color: window4Color, x: window4X, y: window4Y, z: window4Z, rotX: window4RotX, rotY: window4RotY, widthFrac: window4Width, heightFrac: window4Height, urlOrFn: onWindow4Click },
        { mode: window5Mode, label: window5Label, image: window5Image, text: window5Text, color: window5Color, x: window5X, y: window5Y, z: window5Z, rotX: window5RotX, rotY: window5RotY, widthFrac: window5Width, heightFrac: window5Height, urlOrFn: onWindow5Click },
        { mode: window6Mode, label: window6Label, image: window6Image, text: window6Text, color: window6Color, x: window6X, y: window6Y, z: window6Z, rotX: window6RotX, rotY: window6RotY, widthFrac: window6Width, heightFrac: window6Height, urlOrFn: onWindow6Click },
    ]), [
        window1Mode, window1Label, window1Image, window1Text, window1Color, window1X, window1Y, window1Z, window1RotX, window1RotY, window1Width, window1Height, onWindow1Click,
        window2Mode, window2Label, window2Image, window2Text, window2Color, window2X, window2Y, window2Z, window2RotX, window2RotY, window2Width, window2Height, onWindow2Click,
        window3Mode, window3Label, window3Image, window3Text, window3Color, window3X, window3Y, window3Z, window3RotX, window3RotY, window3Width, window3Height, onWindow3Click,
        window4Mode, window4Label, window4Image, window4Text, window4Color, window4X, window4Y, window4Z, window4RotX, window4RotY, window4Width, window4Height, onWindow4Click,
        window5Mode, window5Label, window5Image, window5Text, window5Color, window5X, window5Y, window5Z, window5RotX, window5RotY, window5Width, window5Height, onWindow5Click,
        window6Mode, window6Label, window6Image, window6Text, window6Color, window6X, window6Y, window6Z, window6RotX, window6RotY, window6Width, window6Height, onWindow6Click,
    ]);
    /* ── Refs the rAF loop reads. Mutated in place per-frame — no per-frame
       allocation. ───────────────────────────────────────────────────────── */
    const stageRef = React.useRef(null);
    const windowRefs = React.useRef([null, null, null, null, null, null]);
    const canvasRef = React.useRef(null);
    // Per-window pixel offset (heroPx) from hero centre. The rAF loop reads
    // this directly when building each window's transform.
    //
    // `dragged` semantics: once a user successfully drags a window, its
    // position is OWNED by this ref. The prop-driven sync logic in the rAF
    // loop checks `dragged` and skips overwriting offRef.x/y. This was the
    // snap-back regression: the previous code only checked `dragging`, so
    // the moment `pointerup` cleared the flag, the next frame restored the
    // prop position.
    //
    // `propAnchorX/Y` remembers the prop values at the moment the drag
    // started. When the user edits the slider in the customizer, the new
    // prop differs from the anchor → we reset `dragged` and re-sync to
    // the prop. (Lets the customizer still override; just stops the
    // pointerup snap-back.)
    const windowOffsetPxRef = React.useRef(Array.from({ length: 6 }, () => ({
        x: 0, y: 0,
        pressed: false,
        dragging: false,
        dragged: false,
        propAnchorX: NaN,
        propAnchorY: NaN,
        dragStartX: 0, dragStartY: 0,
        grabOffsetX: 0, grabOffsetY: 0,
        pendingClick: null,
    })));
    // Ring buffer for the trail. Allocate once, mutate in place.
    const trailRef = React.useRef({ xs: new Float32Array(64), ys: new Float32Array(64), ts: new Float32Array(64), head: 0, filled: 0 });
    const pointerStateRef = React.useRef({ x: 0.5, y: 0.5, px: 0, py: 0, active: false, over: false });
    const smoothedInputRef = React.useRef({ x: 0.5, y: 0.5 });
    const emitterRef = React.useRef({ lastX: 0, lastY: 0, lastEmittedX: -1e9, lastEmittedY: -1e9 });
    // Index of the window currently under the pointer, if it has a click
    // handler. -1 means no clickable hover. Drives the arrow→hand swap on
    // the custom pointer.
    const hoverIndexRef = React.useRef(-1);
    const arrowSpriteRef = React.useRef(null);
    const handSpriteRef = React.useRef(null);
    const spriteKeyRef = React.useRef('');
    // Resize trail canvas to actual hero pixel size.
    React.useEffect(() => {
        const cv = canvasRef.current;
        if (!cv)
            return;
        const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);
        const w = Math.max(2, Math.floor((size.width || cv.clientWidth || 1440)));
        const h = Math.max(2, Math.floor((size.height || cv.clientHeight || 720)));
        cv.width = Math.floor(w * dpr);
        cv.height = Math.floor(h * dpr);
        const ctx = cv.getContext('2d');
        if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.imageSmoothingEnabled = false;
        }
    }, [size.width, size.height]);
    // Mirror runtime pointer/input into refs.
    React.useEffect(() => {
        if (pointer) {
            pointerStateRef.current.x = pointer.x;
            pointerStateRef.current.y = pointer.y;
            pointerStateRef.current.px = pointer.px;
            pointerStateRef.current.py = pointer.py;
            pointerStateRef.current.active = !!pointer.active;
            pointerStateRef.current.over = !!pointer.over;
        }
    }, [pointer]);
    /* ── Whole-window drag handlers ────────────────────────────────────
       The entire window root carries pointerdown/move/up. We track the
       pointer-down position; if movement exceeds DRAG_THRESHOLD in client
       coords, the gesture becomes a drag and click is suppressed. If it
       stays under threshold and the window has a click handler, the
       release fires the handler.

       Title-bar still works (the events bubble up to the window root).
       Per-window event delegation lives here so we share state cleanly. */
    const makeWindowHandlers = (i) => {
        const slot = slots[i];
        const clickFn = slot ? makeClickHandler(slot.urlOrFn) : null;
        const slotHasClick = slot ? hasClickHandler(slot.urlOrFn) : false;
        return {
            onPointerEnter: () => {
                if (slotHasClick)
                    hoverIndexRef.current = i;
            },
            onPointerLeave: () => {
                if (hoverIndexRef.current === i)
                    hoverIndexRef.current = -1;
            },
            onPointerDown: (e) => {
                const stage = stageRef.current;
                if (!stage || !slot)
                    return;
                const rect = stage.getBoundingClientRect();
                const heroCx = rect.left + rect.width / 2;
                const heroCy = rect.top + rect.height / 2;
                const w = Math.max(2, size.width || rect.width || 1440);
                const h = Math.max(2, size.height || rect.height || 720);
                const ref = windowOffsetPxRef.current[i];
                // If the window hasn't been dragged before, prime the ref
                // from the prop so the first drag-frame matches what was
                // rendered.
                if (!ref.dragged) {
                    ref.x = slot.x * w / 100;
                    ref.y = slot.y * h / 100;
                }
                // Anchor the prop values so we can detect a future
                // customizer edit and let it override `dragged`.
                ref.propAnchorX = slot.x;
                ref.propAnchorY = slot.y;
                ref.pressed = true;
                ref.dragStartX = e.clientX;
                ref.dragStartY = e.clientY;
                ref.grabOffsetX = (e.clientX - heroCx) - ref.x;
                ref.grabOffsetY = (e.clientY - heroCy) - ref.y;
                ref.dragging = false; // not yet — wait for threshold
                ref.pendingClick = slotHasClick
                    ? { x: e.clientX, y: e.clientY, t: performance.now(), pointerId: e.pointerId, canceled: false }
                    : null;
                try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                }
                catch { }
                e.preventDefault(); // prevent text selection + native drag
            },
            onPointerMove: (e) => {
                const ref = windowOffsetPxRef.current[i];
                const stage = stageRef.current;
                if (!stage || !slot)
                    return;
                // Ignore moves that aren't part of an active press on this
                // window. Hover bookkeeping happens in enter/leave.
                if (!ref.pressed)
                    return;
                const dxC = e.clientX - ref.dragStartX;
                const dyC = e.clientY - ref.dragStartY;
                // Promote to drag once we cross the threshold.
                if (!ref.dragging && (dxC * dxC + dyC * dyC) > DRAG_THRESHOLD * DRAG_THRESHOLD) {
                    ref.dragging = true;
                    if (ref.pendingClick)
                        ref.pendingClick.canceled = true;
                }
                if (!ref.dragging)
                    return;
                const rect = stage.getBoundingClientRect();
                const heroCx = rect.left + rect.width / 2;
                const heroCy = rect.top + rect.height / 2;
                const w = Math.max(2, size.width || rect.width || 1440);
                const h = Math.max(2, size.height || rect.height || 720);
                const minDim = Math.min(w, h);
                const winW = slot.widthFrac * minDim;
                const winH = slot.heightFrac * minDim;
                const pxX = (e.clientX - heroCx) - ref.grabOffsetX;
                const pxY = (e.clientY - heroCy) - ref.grabOffsetY;
                const maxX = w / 2 - winW / 2;
                const maxY = h / 2 - winH / 2;
                ref.x = Math.max(-maxX, Math.min(maxX, pxX));
                ref.y = Math.max(-maxY, Math.min(maxY, pxY));
                ref.dragged = true; // mark ownership — survives pointerup
            },
            onPointerUp: (e) => {
                const ref = windowOffsetPxRef.current[i];
                if (!ref.pressed)
                    return;
                const wasDragging = ref.dragging;
                ref.dragging = false;
                ref.pressed = false;
                const pending = ref.pendingClick;
                ref.pendingClick = null;
                ref.dragStartX = 0;
                ref.dragStartY = 0;
                try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                }
                catch { }
                // Fire click only if (a) we never crossed the threshold,
                // (b) the press wasn't otherwise canceled, (c) the press
                // was reasonably recent (treat as a tap, not a long hold).
                if (!wasDragging && pending && !pending.canceled && clickFn) {
                    if (performance.now() - pending.t <= 700) {
                        clickFn(e);
                    }
                }
            },
            onPointerCancel: (e) => {
                const ref = windowOffsetPxRef.current[i];
                ref.dragging = false;
                ref.pressed = false;
                ref.pendingClick = null;
                ref.dragStartX = 0;
                ref.dragStartY = 0;
                try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                }
                catch { }
            },
        };
    };
    /* ── Animation loop ─────────────────────────────────────────────── */
    useHeroAnimationFrame(props.rootRef, ({ elapsed, delta }) => {
        const stage = stageRef.current;
        if (!stage)
            return;
        const sw = Math.max(2, size.width || stage.clientWidth || 1440);
        const sh = Math.max(2, size.height || stage.clientHeight || 720);
        const minDim = Math.min(sw, sh);
        // Lazy-build sprites. Rebuild only when the style or color changes.
        // Sprite selection by windowStyle:
        //   win95         — pixel-art arrow + finger hand, classic black
        //                   outline / white fill (color overrides the
        //                   "black" outline so the trail can tint).
        //   winxp         — anti-aliased SVG arrow + finger hand, Luna
        //                   gradient. Color tint is ignored — XP arrows
        //                   were always the same grey gradient.
        //   macos-classic — black-filled Mac OS 9 arrow + open-hand
        //                   grabber, with a white 1-px halo encoded in
        //                   the grid. Color tints the BLACK fill.
        const wantKey = `${windowStyle}|${cursorTrailColor}|2`;
        if (spriteKeyRef.current !== wantKey) {
            const scale = 2;
            if (windowStyle === 'winxp') {
                arrowSpriteRef.current = buildSvgArrowWinXP(scale);
                handSpriteRef.current = buildSvgHandWinXP(scale);
            }
            else if (windowStyle === 'macos-classic') {
                // Mac OS classic: black fill ('#') with white outline ('o').
                // The cursorTrailColor replaces the BLACK in the bitmap so
                // the trail can be tinted (default #1c1c1c reads as black).
                arrowSpriteRef.current = buildPixelSprite(MAC_CLASSIC_ARROW, scale, cursorTrailColor, '#ffffff', 0, 0);
                handSpriteRef.current = buildPixelSprite(MAC_CLASSIC_HAND, scale, cursorTrailColor, '#ffffff', 5, 0);
            }
            else {
                // win95 (default): black outline ('#'), white fill ('o').
                arrowSpriteRef.current = buildPixelSprite(WIN95_ARROW, scale, cursorTrailColor, '#ffffff', 0, 0);
                handSpriteRef.current = buildPixelSprite(WIN95_HAND, scale, cursorTrailColor, '#ffffff', 5, 0);
            }
            spriteKeyRef.current = wantKey;
        }
        // Smooth parallax input.
        const ix = input && typeof input.x === 'number' ? input.x : 0.5;
        const iy = input && typeof input.y === 'number' ? input.y : 0.5;
        const tau = 0.18;
        const k = 1 - Math.exp(-Math.max(0.001, delta) / tau);
        smoothedInputRef.current.x += (ix - smoothedInputRef.current.x) * k;
        smoothedInputRef.current.y += (iy - smoothedInputRef.current.y) * k;
        const px = (smoothedInputRef.current.x - 0.5) * 2;
        const py = (smoothedInputRef.current.y - 0.5) * 2;
        // Stage tilt.
        const stageTiltDeg = reducedMotion ? 0 : 4 * parallaxStrength;
        const tiltY = -px * stageTiltDeg;
        const tiltX = py * stageTiltDeg;
        stage.style.transform = `rotateX(${tiltX.toFixed(3)}deg) rotateY(${tiltY.toFixed(3)}deg)`;
        const refs = windowRefs.current;
        const ambient = reducedMotion ? 0 : ambientFloat;
        for (let i = 0; i < slots.length; i++) {
            const el = refs[i];
            const s = slots[i];
            if (!el || !s || s.mode === 'hidden')
                continue;
            const offRef = windowOffsetPxRef.current[i];
            // Prop change detection: if the customizer slider moved the
            // window since the last drag, re-sync and drop the `dragged`
            // ownership flag — the customizer is now authoritative again.
            if (offRef.dragged && !offRef.dragging) {
                if (offRef.propAnchorX !== s.x || offRef.propAnchorY !== s.y) {
                    offRef.dragged = false;
                    offRef.propAnchorX = s.x;
                    offRef.propAnchorY = s.y;
                }
            }
            if (!offRef.dragging && !offRef.dragged) {
                // Drive from props — convert heroPct → heroPx each frame
                // so resize stays consistent without needing an effect.
                offRef.x = s.x * sw / 100;
                offRef.y = s.y * sh / 100;
            }
            const winW = s.widthFrac * minDim;
            const winH = s.heightFrac * minDim;
            el.style.width = `${winW.toFixed(2)}px`;
            el.style.height = `${winH.toFixed(2)}px`;
            // Clamp pixel offset so window stays inside the hero bounds.
            const maxX = sw / 2 - winW / 2;
            const maxY = sh / 2 - winH / 2;
            const clampedX = Math.max(-maxX, Math.min(maxX, offRef.x));
            const clampedY = Math.max(-maxY, Math.min(maxY, offRef.y));
            const depthFactor = Math.max(0.4, Math.min(1.6, 1 + s.z / 400));
            const shiftX = -px * 30 * parallaxStrength * depthFactor;
            const shiftY = -py * 20 * parallaxStrength * depthFactor;
            // Ambient float — pause while dragging this window.
            const dragging = offRef.dragging;
            const ambW = dragging ? 0 : ambient;
            const phase = i * 1.7;
            const ax = Math.sin(elapsed * 0.5 + phase) * 4 * ambW;
            const ay = Math.cos(elapsed * 0.4 + phase * 1.3) * 5 * ambW;
            const ar = Math.sin(elapsed * 0.3 + phase * 0.9) * 1.2 * ambW;
            // Image sway — subtle back-and-forth on image windows.
            // Reduced motion freezes it. Per-slot phase offset 0.3s so
            // they don't all sway in unison.
            let swayX = 0;
            if (!reducedMotion && s.mode === 'image') {
                const swayPhase = elapsed * 0.5 + i * 0.3;
                swayX = Math.sin(swayPhase * Math.PI * 2 / 1.0) * 4; // ≈4px, period derived from sin freq
            }
            el.style.transform =
                `translate(-50%, -50%) ` +
                    `translate3d(${(clampedX + shiftX + ax + swayX).toFixed(2)}px, ${(clampedY + shiftY + ay).toFixed(2)}px, ${s.z}px) ` +
                    `rotateX(${(s.rotX).toFixed(3)}deg) ` +
                    `rotateY(${(s.rotY + ar).toFixed(3)}deg)`;
        }
        /* ── Cursor + trail.
           When `customCursor` is OFF we skip ALL canvas work AND drain
           the trail ring buffer so re-enabling doesn't show ghost samples
           from the disabled period. When ON, we draw the OS-style sprite
           as the live pointer and (if `showCursorTrail`) the fading trail. */
        const cv = canvasRef.current;
        if (!cv)
            return;
        const ctx = cv.getContext('2d');
        if (!ctx)
            return;
        ctx.clearRect(0, 0, sw, sh);
        if (!customCursor) {
            // Drain the trail buffer so a future toggle-on starts clean,
            // and skip all cursor drawing this frame.
            trailRef.current.filled = 0;
            trailRef.current.head = 0;
            emitterRef.current.lastEmittedX = -1e9;
            emitterRef.current.lastEmittedY = -1e9;
            return;
        }
        const p = pointerStateRef.current;
        const emitter = emitterRef.current;
        // Sample the trail buffer only when the trail is enabled. Skipping
        // the push when off keeps "off → on" toggle clean (no stale
        // samples from when it was off).
        if (showCursorTrail) {
            const dx = p.px - emitter.lastEmittedX;
            const dy = p.py - emitter.lastEmittedY;
            const movedSq = dx * dx + dy * dy;
            if (p.active && cursorTrailLength > 0 && movedSq > 12 * 12) {
                const tr = trailRef.current;
                tr.xs[tr.head] = p.px;
                tr.ys[tr.head] = p.py;
                tr.ts[tr.head] = elapsed;
                tr.head = (tr.head + 1) % tr.xs.length;
                tr.filled = Math.min(tr.filled + 1, tr.xs.length);
                emitter.lastEmittedX = p.px;
                emitter.lastEmittedY = p.py;
            }
        }
        else {
            // Drain the ring buffer when the trail is disabled so re-enabling
            // doesn't immediately render stale ghosts.
            trailRef.current.filled = 0;
            trailRef.current.head = 0;
        }
        emitter.lastX = p.px;
        emitter.lastY = p.py;
        // Pick the live-cursor sprite based on hover index.
        const hoverActive = hoverIndexRef.current >= 0;
        const liveSprite = hoverActive ? handSpriteRef.current : arrowSpriteRef.current;
        // Trail always uses the arrow — a trailing hand looks weird.
        const trailSprite = arrowSpriteRef.current;
        if (showCursorTrail && trailSprite && cursorTrailLength > 0) {
            const tr = trailRef.current;
            const visible = Math.min(cursorTrailLength, tr.filled);
            for (let i = visible - 1; i >= 0; i--) {
                const idx = (tr.head - 1 - i + tr.xs.length) % tr.xs.length;
                const tSample = tr.ts[idx];
                const age = (elapsed - tSample) * cursorTrailFadeSpeed;
                const lifetime = Math.max(0.2, visible * 0.04);
                const lifeT = Math.min(1, age / lifetime);
                const alpha = (1 - lifeT) * (1 - lifeT) * 0.9 * ((visible - i) / visible);
                if (alpha <= 0.01)
                    continue;
                ctx.globalAlpha = alpha;
                ctx.drawImage(trailSprite.canvas, tr.xs[idx] - trailSprite.hotX, tr.ys[idx] - trailSprite.hotY);
            }
            ctx.globalAlpha = 1;
        }
        // Live cursor — ALWAYS drawn (it's the actual pointer; the system
        // cursor is hidden). Even when the pointer is not yet active (no
        // move recorded), we draw at the last known position so the user
        // never sees a blank cursor zone.
        if (liveSprite) {
            ctx.globalAlpha = 1;
            ctx.drawImage(liveSprite.canvas, p.px - liveSprite.hotX, p.py - liveSprite.hotY);
        }
    });
    /* ── Render ─────────────────────────────────────────────────────── */
    const stageStyle = {
        position: 'absolute',
        inset: 0,
        zIndex: 0,
        overflow: 'hidden',
        // @ts-expect-error custom CSS properties
        '--cgl-oip-wallpaper': transparentBackground ? 'transparent' : wallpaperColor,
        '--cgl-oip-dot': dotColor,
        '--cgl-oip-dot-size': `${dotSize}px`,
        '--cgl-oip-dot-spacing': `${dotSpacing}px`,
        '--cgl-oip-vignette': String(Math.max(0, Math.min(1, vignetteStrength))),
        '--cgl-oip-persp': `${perspectiveDistance}px`,
        background: transparentBackground ? 'transparent' : undefined,
        // Hide the system cursor across the entire hero stage ONLY when
        // `customCursor` is on — the OS-style sprite drawn on the canvas
        // IS the pointer in that mode. When off, we leave the system
        // cursor visible by omitting `cursor: none` here AND by gating
        // the cascading `cursor: none !important` rule on descendants via
        // the data attribute below (see style.css).
        cursor: customCursor ? 'none' : undefined,
        // Disable text selection across the entire hero.
        userSelect: 'none',
        WebkitUserSelect: 'none',
        // Prevent native drag-image behavior on images.
        WebkitUserDrag: 'none',
    };
    return (_jsxs(_Fragment, { children: [_jsxs("crazygl-stage", { style: stageStyle, "data-window-style": windowStyle, "data-custom-cursor": customCursor ? '1' : '0', children: [!transparentBackground ? (_jsx("div", { className: "crazygl-oip-wallpaper", "aria-hidden": "true" })) : null, _jsx("div", { className: "crazygl-oip-scene", "aria-hidden": "true", children: _jsx("div", { className: "crazygl-oip-stage3d", ref: stageRef, children: slots.map((slot, i) => {
                                if (slot.mode === 'hidden')
                                    return null;
                                const handlers = makeWindowHandlers(i);
                                const slotHasClick = hasClickHandler(slot.urlOrFn);
                                return (_jsxs("div", { className: `crazygl-oip-window crazygl-oip-window--${windowStyle}`, ref: (el) => { windowRefs.current[i] = el; }, "data-clickable": slotHasClick ? '1' : '0', onPointerEnter: handlers.onPointerEnter, onPointerLeave: handlers.onPointerLeave, onPointerDown: handlers.onPointerDown, onPointerMove: handlers.onPointerMove, onPointerUp: handlers.onPointerUp, onPointerCancel: handlers.onPointerCancel, style: {
                                        width: `${(slot.widthFrac * 800).toFixed(2)}px`,
                                        height: `${(slot.heightFrac * 800).toFixed(2)}px`,
                                        '--cgl-oip-tbar': slot.color,
                                        pointerEvents: 'auto',
                                        touchAction: 'none',
                                        userSelect: 'none',
                                        WebkitUserSelect: 'none',
                                    }, children: [_jsx("div", { className: "crazygl-oip-titlebar", children: windowStyle === 'macos-classic' ? (_jsxs(_Fragment, { children: [_jsxs("span", { className: "crazygl-oip-titlebar-buttons crazygl-oip-titlebar-buttons--mac", children: [_jsx("span", { className: "crazygl-oip-titlebar-button crazygl-oip-titlebar-button--mac-close" }), _jsx("span", { className: "crazygl-oip-titlebar-button crazygl-oip-titlebar-button--mac-min" }), _jsx("span", { className: "crazygl-oip-titlebar-button crazygl-oip-titlebar-button--mac-max" })] }), _jsx("span", { className: "crazygl-oip-titlebar-label crazygl-oip-titlebar-label--mac", children: slot.label || ' ' }), _jsx("span", { className: "crazygl-oip-titlebar-stripes-spacer" })] })) : (_jsxs(_Fragment, { children: [_jsx("span", { className: "crazygl-oip-titlebar-label", children: slot.label || ' ' }), _jsxs("span", { className: "crazygl-oip-titlebar-buttons", children: [_jsx("span", { className: "crazygl-oip-titlebar-button", children: "_" }), _jsx("span", { className: "crazygl-oip-titlebar-button", children: "\u25A2" }), _jsx("span", { className: "crazygl-oip-titlebar-button", children: "\u00D7" })] })] })) }), _jsx(WindowBody, { slot: slot })] }, i));
                            }) }) }), !transparentBackground ? (_jsx("div", { className: "crazygl-oip-vignette", "aria-hidden": "true" })) : null] }), _jsx("crazygl-content", { children: _jsx("div", { className: "crazygl-oip-content", children: content.node }) }), _jsx("canvas", { ref: canvasRef, className: "crazygl-oip-trail", "aria-hidden": "true" })] }));
}
/* Window body — dispatches on `mode`. Click handling now lives on the
   window root (drag-from-anywhere), so the body is just visual. */
function WindowBody({ slot }) {
    if (slot.mode === 'image') {
        return (_jsx("div", { className: "crazygl-oip-body", "data-mode": "image", children: slot.image ? (_jsx("img", { src: slot.image, alt: "", loading: "lazy", decoding: "async", crossOrigin: "anonymous", draggable: false })) : null }));
    }
    if (slot.mode === 'text') {
        return (_jsxs("div", { className: "crazygl-oip-body", "data-mode": "text", children: [slot.text, _jsx("span", { className: "crazygl-oip-blink" })] }));
    }
    // decoration
    const cols = (slot.widthFrac * 800) < 220 ? 2 : 3;
    const count = cols === 2 ? 4 : 6;
    const icons = DECORATION_ICONS.slice(0, count);
    return (_jsx("div", { className: "crazygl-oip-body", "data-mode": "decoration", style: { gridTemplateColumns: `repeat(${cols}, 1fr)` }, children: icons.map((ic, i) => (_jsxs("div", { className: "crazygl-oip-icon", children: [_jsx("div", { className: "crazygl-oip-icon-art", "data-icon": ic.id }), _jsx("div", { className: "crazygl-oip-icon-label", children: ic.label })] }, i))) }));
}
export { metadata };
export default function OldInternetPortal(props) {
    return _jsx(CrazyGLWrapper, { hero: PortalHero, metadata: metadata, ...props });
}
