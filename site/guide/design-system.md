---
title: "Design systems: one look and voice for each project"
description: How to keep the colours, text styles, components, screens and voice of a project in one place that you and its agent both read and change.
---

# Design systems

A design system keeps the look and the voice of a project in one place: its colours, text styles, spacing, corners, shadows, lines, components, animations, whole screens, the way it talks to its users, and its logos and pictures. You and the workspace's agent both read and change it. Each workspace has its own design systems, so the design of one client never shows in another client's workspace.

A workspace can hold several design systems, such as one for a website and one for a phone app. Each design system has its own colours, components and screens, and nothing in one shows in another.

A design system is an artifact, as a page is. The **Artifacts** place in the sidebar lists both kinds. The [Artifacts](/guide/artifacts) page tells how that place works.

The agent can make a live example of a component, an animation or a whole screen. You see it work in the design system, in the light and the dark look, at the width of a phone, a tablet or a computer. You can comment on any part of it and send a suggestion to the agent.

## Opening a design system

Press **Artifacts** in the sidebar, then choose the chip **Design systems**. Press the card of a design system to open it. It shows the design-system symbol.

You can also ask the workspace's agent, for example "Create the design system for this project". When the agent finishes, it answers with a link to the design system, which opens it in the same tab.

The header at the top shows **Artifacts**. Press it to go back to the Artifacts place. When the design system sits inside another artifact, its path is above its name. Press a part of the path to open it.

## Your design systems

In the Artifacts place, each design system has a card. A card shows its first five colours, and "Aa" in its first font with the names of its fonts. It also shows the name and when the design system last changed.

- To open a design system, press its card.
- To make a new design system, press **New artifact** at the top right of the Artifacts place, then choose **Design system**. It is empty, and it has a name such as "Design system 2" until you change it.
- To change the name, open the design system, press **⋯** at the top, then choose **Rename**. The name in the Overview is the same name.
- To delete a design system with everything in it, open it, press **⋯** at the top, then choose **Delete**. The design system goes to the **Deleted** list of the Artifacts place, with everything that it holds. You can also choose **Delete** in its **⋯** menu in the Artifacts place.
- To move a design system, choose **Move to…** in its **⋯** menu in the Artifacts place. A design system can sit inside a page, and a page can sit inside a design system.

A workspace holds up to 50 design systems. A design system in the **Deleted** list does not count.

## Bringing a design system back

The **Deleted** list shows a deleted design system with the design-system symbol. You cannot open it there.

- To bring it back, press **Bring back**. It returns to where it was, with its sections, items and comments. If another design system took its name in the meantime, the returned design system gets a number after its name, such as "Brand 2".
- To remove it for good, press **Remove for good**, then confirm. Only you can do this, and it cannot be undone.

While a design system is in the **Deleted** list, the agent cannot read it, change it or comment on it.

## Finding a design system

The **Find an artifact** box of the Artifacts place finds a design system by its name or its path. The search of the command bar (Ctrl and K) also finds a design system by its name, in the section **Artifacts**. In a workspace, it also finds a design system by the words inside it: its summary, the notes of its sections, and the names and descriptions of its colours, text styles, components and screens. A result says that it is a design system, and opens it. When the agent searches the workspace's pages, it finds design systems in the same way.

Each design system has its own address, and so has each section and each item in it. You can keep a link to one colour or one mockup, or send the link to someone in the workspace. The Back button of the browser returns to what you saw before.

When the workspace has more than one design system, tell the agent which one to use, for example "Use the Phone app design system". You can also ask it to make a new one, for example "Make a new design system called Window posters".

## Starting a design system

A new design system is empty and shows **Start the design system**.

- To have the agent make it, keep or change the request in the box, then press **Send to** and the agent's name. The agent gets the request in a new thread. Its changes show in the design system while it works.
- To make it yourself, press **fill it in yourself**. The Overview opens for you to fill.

## The sections

The list on the left shows the twelve sections. A number shows how many items a section holds, and the word "empty" marks a section that holds nothing yet.

The **Overview** shows a small part of each section on one screen: the colours, the text styles, some components and some mockups. Press **See all** beside a part to open its section.

To find one item, type in **Find an item** above the list. It looks through the names, the values and the descriptions of every section.

| Section | What it holds |
|---|---|
| Overview | The design system's name, what it is, who it is for, a few words for its personality, its principles, and the style sheet of your project. |
| Colours | Each colour in the light and the dark look, in groups, with when to use it. When a colour names the colour it sits on, the card shows the contrast and whether text in it is easy to read. |
| Typography | Each text style, shown as a sample: font, size, weight, line height and letter spacing. |
| Spacing | The steps of space, drawn as bars. |
| Corner radius | How round the corners are, drawn on a box. |
| Shadows | Each shadow, drawn on a light and a dark card. |
| Strokes | Each line width and style, drawn on a light and a dark box. A line can have its own colour in the dark look. |
| Components | The building blocks, such as buttons and cards, running live. |
| Animations | How things move: the speeds and easings of small movements, such as a press or a hover, and animations with their timing. |
| Mockups | Whole screens, which the agent writes or you lay out from components. |
| Communication style | How the product talks to its users: from "few words and more symbols" to "explain everything fully", its tone, words to use and avoid, and examples. |
| Assets | Logos, icons, pictures and fonts. |

Each section also has **Notes and rules**, for what to follow and what to avoid, and **Comments** on the whole section.

The **Light** and **Dark** choice at the top of a section with previews changes their look, so you can check both looks of your project. It does not change the look of Catervas itself. Previews start in the look of your dashboard.

## Copying values and downloading them

Press the copy symbol beside a value to copy it, such as `#1F6FEB` or `var(--ds-color-primary)`.

To take the whole design system to another tool, press the download symbol at the top, then choose:

- **CSS**, a file with every value as a CSS variable, for a website or an app.
- **Design tokens**, a file in the standard Design Tokens format, which design tools can read.

## When something is missing

A design system tells you when a part of it cannot show as the agent meant it:

- **A font is not in the design system.** Text shows in another font until you add the font's file. Press **Add the files**, or ask the agent.
- **An item uses a name that the design system does not have**, such as a colour that somebody deleted, or a value from a style sheet that you did not add. That part shows black or not at all. The notice names each item. Press the button that asks the agent to correct them.

The agent gets the same warnings when it saves an item.

## Adding and changing items

1. Open a section.
2. Press **Add** and the name of the item, such as **Add colour**.
3. Fill in the name and the fields, then press **Save**.

To change an item, press it. To delete it, press it, then press **Delete** at the foot of the panel. A component, an animation or a mockup opens at full size. Press **Edit** there to change it.

You do not have to write code to add a component, an animation or a mockup. Press the button in the panel that asks the agent, and describe what you want.

To change the order of a section, drag an item to a new place. You can also select an item and press **Alt** with an arrow key.

To add assets, drop files on the dashed box in **Assets**, or press **Choose files**. A design system keeps SVG, PNG, JPEG, GIF and WebP pictures and WOFF, TTF and OTF fonts of up to 2 MB. A font that you add is used in the type samples and in every preview.

## Going back to an earlier version

Catervas keeps what each item was before a change, by you or by an agent. So a wrong change is easy to correct.

1. Open the item.
2. For a component, an animation or a mockup, open **History** in the panel on the right. For a colour or another value, open **History** at the foot of its panel.
3. Press **Look at it** to see an earlier version of a component, an animation or a mockup in the preview.
4. Press **Bring back** beside the version you want.

The version comes back as a new one, and the versions after it stay in the list. The list says who made each version, when, and what it changed. Each item keeps its newest 30 versions. A very large item keeps fewer.

The notes of a section have a history too, under **History of the notes**. In **Overview** and **Communication style**, **History of this section** covers the fields and the notes.

When you delete an item, press **Undo** in the message at the foot of the screen. Later, open the section and press the line below its items, such as **2 deleted components**, then **Bring back**. The item returns without its comments.

You can also ask the agent, for example "Bring back the button as it was yesterday".

## Speeds and easings for small movements

A speed is how long a small movement takes, such as 120ms for a button that you press. An easing is how the movement starts and stops, such as fast at first and slow at the end. Your agent uses them for every hover, press and other small movement, so that the whole project moves in the same way.

1. Open **Animations**.
2. Press **Add speed** or **Add easing**.
3. Fill in the name, the duration or the easing, and when to use it. Then press **Save**.

A speed takes a time, such as `120ms` or `0.2s`. An easing takes a name, such as `ease-out`, or a curve, such as `cubic-bezier(0.2, 0, 0, 1)`. Each card shows the name that the agent's code uses, such as `var(--ds-motion-fast)`. Point at a card to see the movement. It does not move when your computer asks for less motion.

## Seeing components, animations and screens

Each component and mockup shows a small live preview on its card. An animation shows one still picture until you press **Play**, so that nothing moves by itself. Press **Replay** to see it again.

Press the arrows on a card to open it at full size. There you can:

- Choose **Light** or **Dark**.
- Choose the width: **Own size**, **Phone**, **Tablet** or **Desktop**. A preview that is wider than the space is made smaller to fit. Press the percentage to see it at full size. On a phone, the preview has the width of the phone.
- Hide the panel on the right to give the preview more room.
- Go to the item before or after with the arrows at the top.
- Read **About** for what the item is and when to use it.
- Copy its **Code**, or change it and press **Save and run**.

A preview runs inside a closed frame. Its code cannot reach Catervas, your sign-ins or the internet, so a preview shows only what is inside it.

## Components in React

When your project uses React, your agent writes the components, animations and mockups in React too. The preview runs the same code that goes into your product. So a mockup looks and works like the real screen, and nobody has to write it a second time.

- **One button everywhere.** A mockup uses the components of the design system. When the button changes, each mockup with that button changes too.
- **Examples.** A component shows its states and kinds side by side, such as "Main", "Plain" and "Off", each with its name. When a component is open at full size, choose one of them in **Example** to see it alone.
- **What it takes.** **About** lists the props of the component, which are the settings that other code can give it. It also says which items the component is made of and where it is used. Press a name to open that item.
- **Its code.** Open **Code** and press **Copy** to put the component into your project.

The code can import React and the other components of the same design system by their names, such as `import { Button } from "./Button"`. The icons of `lucide-react` work too, and so do the small packages that many projects use: `clsx`, `tailwind-merge`, `class-variance-authority`, Radix `Slot`, and the links and pictures of Next.js and React Router. It cannot load other packages, because the preview loads nothing from the internet. When the code is wrong, the message says which line to correct.

When your project has code, your agent names the files of your components, and Catervas reads the code from them. So the design system shows your real components, and nobody writes the code two times. For a new component, the agent writes the file in your project first. The files that the component imports, such as small helpers and pictures, come with it. **About** shows all these files. When a file changes later, Catervas tells the agent the next time that it reads the design system. The agent then brings the design system up to date. You can also ask for it.

### The style sheet of your project

A project often has one style sheet with its basic rules, such as `src/index.css`. Your agent puts it into the **Overview**, and from then on it is in every preview. You can read it at the foot of the Overview, or change it with **Edit**.

When the style sheet uses Tailwind, the Tailwind classes in your components work in the previews. The colours, spaces, corners and shadows of the design system are Tailwind names too. For example, the class `bg-leaf` gives the colour "Leaf". When your style sheet has the same name, your style sheet wins.

::: tip Note
A preview cannot run the plugins of Tailwind, or load a style sheet from another package or address. Catervas tells your agent which ones it left out. A preview also refuses the Tailwind rule `@source`, and a style sheet that needs more than ten seconds.
:::

### A project without React

A project that does not use React keeps its components in HTML and CSS. A component in HTML can have examples too.

## Approving a mockup

A mockup can have a state, which tells your agents whether to build it:

| State | What it means |
|---|---|
| Proposal | An idea for you to look at. |
| Approved | You agree with it, and an agent can build it. |
| Built | The product looks like this now. |
| Old | It is kept for reference. Agents do not follow it. |

To approve a mockup, open it at full size and press **Approve**. You can choose another state beside that button. Only a person can approve. When an agent changes the picture of an approved mockup, the mockup becomes a proposal again, so that you see the change first.

When mockups have states, the buttons above them show only the mockups of one state.

## Going through a mockup in its own tab

Click the picture of a mockup to open it alone in a new browser tab. You can also press the arrow out of a box on its card, or **New tab** when the mockup is open at full size.

The tab shows the whole screen at the size of the tab, with nothing of Catervas around it. Scroll through it and use its buttons and links as a visitor does. It keeps the design system's current colours and text styles, in the look you chose: **Light** or **Dark**.

The mockup still runs inside the same closed frame, so it cannot reach Catervas or your sign-ins. The tab shows the mockup as it was when the tab opened: reload the tab to see later changes. In Catervas on your own computer, a link to another site or another address shows an empty page.

## Laying out a screen from components

1. Open **Mockups**.
2. Press **Lay out components**.
3. Give the mockup a name.
4. Drag components from the list on the left onto the canvas, or press **Add** beside one.
5. Drag a component to move it. Drag the small square at its corner to change its size.
6. Press **Save mockup**.

When a component has examples, one of them stands on the canvas. Choose the component, then choose another one in **Example** at the top.

To move the chosen component with the keyboard, press the arrow keys, with **Shift** for bigger steps. Press **Delete** to take it off the canvas. To change a saved layout later, open the mockup and press **Edit layout**.

## Comments and suggestions

To comment on a spot of a preview:

1. Open the component, animation or mockup at full size.
2. Press **Comment on a spot**, then click the spot.
3. Choose **Comment** or **Suggestion**, write it, then press **Post**.

A numbered pin marks the spot, and the same number shows beside the comment. To comment on a colour or another item, press the item and write in **Comments** in its panel.

To have the agent make a suggested change, press **Send to** and the agent's name on the suggestion. The agent gets it in a new thread. When it makes the change, it replies to the suggestion and marks it done.

Press **Comments** at the top to see every open comment of the design system in one list.

## Asking the agent for changes

Open the design system, then press **Ask** and the agent's name at the top. The agent's thread names the design system, so it changes that one. Write what you want, or pick one of the examples, such as "Make a mockup of the main screen on a phone", then press **Send to** and the agent's name.

The agent reads the design system before it makes anything people see, and follows it.
