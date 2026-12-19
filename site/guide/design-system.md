# Design systems

A design system keeps the look and the voice of a project in one place: its colours, text styles, spacing, corners, shadows, lines, components, animations, whole screens, the way it talks to its users, and its logos and pictures. You and the workspace's agent both read and change it. Each workspace has its own design systems, so the design of one client never shows in another client's workspace.

A workspace can hold several design systems, such as one for a website and one for a phone app. Each design system has its own colours, components and screens, and nothing in one shows in another.

A design system is an artifact, as a page is. The **Artifacts** place in the sidebar lists both kinds. The [Artifacts](/guide/artifacts) page tells how that place works.

The agent can make a live example of a component, an animation or a whole screen. You see it work in the design system, in the light and the dark look, at the width of a phone, a tablet or a computer. You can comment on any part of it and send a suggestion to the agent.

## Opening a design system

Press **Artifacts** in the sidebar, then choose the chip **Design systems**. Press the card of a design system to open it. You can also open the tree under **Artifacts** in the sidebar and press the design system's row. It shows the purple design-system symbol.

You can also ask the workspace's agent, for example "Create the design system for this project". When the agent finishes, it answers with a link to the design system, which opens it in the same tab.

Above the name of an open design system is its path: the workspace, then each artifact that it sits inside. Press a part of the path to open it. The header at the top shows **Artifacts**. Press it to go back to the Artifacts place.

## Your design systems

In the Artifacts place, each design system has a card. A card shows its first five colours, and "Aa" in its first font with the names of its fonts. It also shows the name and when the design system last changed.

- To open a design system, press its card.
- To make a new design system, press **New artifact** at the top right of the Artifacts place, then choose **Design system**. It is empty, and it has a name such as "Design system 2" until you change it.
- To change the name, open the design system and press the pencil beside its name. The name in the Overview is the same name.
- To delete a design system with everything in it, open it, press **Delete** at the top, then press **Delete** again. The design system goes to the **Deleted** list in the sidebar, with everything that it holds. You can also choose **Delete** in its **⋯** menu in the tree.
- To move a design system, drag its row in the tree, or choose **Move to…** in its **⋯** menu. A design system can sit inside a page, and a page can sit inside a design system.

A workspace holds up to 50 design systems. A design system in the **Deleted** list does not count.

## Bringing a design system back

The **Deleted** list shows a deleted design system with the design-system symbol. You cannot open it there.

- To bring it back, press **Bring back**. It returns to where it was, with its sections, items and comments. If another design system took its name in the meantime, the returned design system gets a number after its name, such as "Brand 2".
- To remove it for good, press **Remove for good**, then confirm. Only you can do this, and it cannot be undone.

While a design system is in the **Deleted** list, the agent cannot read it, change it or comment on it.

## Finding a design system

The **Find an artifact** box of the Artifacts place finds a design system by its name or its path. The search of the command bar (Ctrl and K) also finds a design system by its name, in the section **Artifacts**. In a workspace, it also finds a design system by the words inside it: its summary, the notes of its sections, and the names and descriptions of its colours, text styles, components and screens. A result says that it is a design system, and opens it. When the agent searches the workspace's pages, it finds design systems in the same way.

Each design system has its own address, so you can keep a link to it or send the link to someone in the workspace.

When the workspace has more than one design system, tell the agent which one to use, for example "Use the Phone app design system". You can also ask it to make a new one, for example "Make a new design system called Window posters".

## Starting a design system

A new design system is empty and shows **Start the design system**.

- To have the agent make it, keep or change the request in the box, then press **Send to** and the agent's name. The agent gets the request as a card on the board. Its changes show in the design system while it works.
- To make it yourself, press **fill it in yourself**. The Overview opens for you to fill.

## The sections

The list on the left shows the twelve sections. A green dot means that a section holds something, and an empty ring means that it is still empty. A number shows how many items a section holds.

| Section | What it holds |
|---|---|
| Overview | The design system's name, what it is, who it is for, a few words for its personality, and its principles. |
| Colours | Each colour in the light and the dark look, with when to use it. When a colour names the colour it sits on, the card shows the contrast and whether text in it is easy to read. |
| Typography | Each text style, shown as a sample: font, size, weight, line height and letter spacing. |
| Spacing | The steps of space, drawn as bars. |
| Corner radius | How round the corners are, drawn on a box. |
| Shadows | Each shadow, drawn on a light and a dark card. |
| Strokes | Each line width and style, drawn on a box. |
| Components | The building blocks, such as buttons and cards, running live. |
| Animations | How things move: the speeds and easings of small movements, such as a press or a hover, and animations with their timing. |
| Mockups | Whole screens, which the agent writes or you lay out from components. |
| Communication style | How the product talks to its users: from "few words and more symbols" to "explain everything fully", its tone, words to use and avoid, and examples. |
| Assets | Logos, icons, pictures and fonts. |

Each section also has **Notes and rules**, for what to follow and what to avoid, and **Comments** on the whole section.

The **Light** and **Dark** choice at the top changes the look of every preview, so you can check both looks of your project. It does not change the look of Catervas itself.

## Adding and changing items

1. Open a section.
2. Press **Add** and the name of the item, such as **Add colour**.
3. Fill in the name and the fields, then press **Save**.

To change an item, press it. To delete it, press it, then press **Delete** at the foot of the panel.

To change the order of a section, drag an item to a new place. You can also select an item and press **Alt** with an arrow key.

To add assets, drop files on the dashed box in **Assets**, or press **Choose files**. A design system keeps SVG, PNG, JPEG, GIF and WebP pictures and WOFF, TTF and OTF fonts of up to 2 MB. A font that you add is used in the type samples and in every preview.

## Speeds and easings for small movements

A speed is how long a small movement takes, such as 120ms for a button that you press. An easing is how the movement starts and stops, such as fast at first and slow at the end. Your agent uses them for every hover, press and other small movement, so that the whole project moves in the same way.

1. Open **Animations**.
2. Press **Add speed** or **Add easing**.
3. Fill in the name, the duration or the easing, and when to use it. Then press **Save**.

A speed takes a time, such as `120ms` or `0.2s`. An easing takes a name, such as `ease-out`, or a curve, such as `cubic-bezier(0.2, 0, 0, 1)`. Each card shows the name that the agent's code uses, such as `var(--ds-motion-fast)`. Point at a card to see the movement. It does not move when your computer asks for less motion.

## Seeing components, animations and screens

Each component and mockup shows a small live preview on its card. An animation stays still until you press **Play**, so that nothing moves by itself. Press **Replay** to see it again.

Press the arrows on a card to open it at full size. There you can:

- Choose **Light** or **Dark**.
- Choose the width: **Fit**, **Phone**, **Tablet** or **Desktop**.
- Read **About** for what the item is and when to use it.
- Read and change its **Code**, then press **Save and run**.

A preview runs inside a closed frame. Its code cannot reach Catervas, your sign-ins or the internet, so a preview shows only what is inside it.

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

To move the chosen component with the keyboard, press the arrow keys, with **Shift** for bigger steps. Press **Delete** to take it off the canvas. To change a saved layout later, open the mockup and press **Edit layout**.

## Comments and suggestions

To comment on a spot of a preview:

1. Open the component, animation or mockup at full size.
2. Press **Comment on a spot**, then click the spot.
3. Choose **Comment** or **Suggestion**, write it, then press **Post**.

A numbered pin marks the spot, and the same number shows beside the comment. To comment on a colour or another item, press the item and write in **Comments** in its panel.

To have the agent make a suggested change, press **Send to** and the agent's name on the suggestion. The agent gets it as a card on the board. When it makes the change, it replies to the suggestion and marks it done.

Press **Comments** at the top to see every open comment of the design system in one list.

## Asking the agent for changes

Open the design system, then press **Ask** and the agent's name at the top. The agent's card names the design system, so it changes that one. Write what you want, or pick one of the examples, such as "Make a mockup of the main screen on a phone", then press **Send to** and the agent's name.

The agent reads the design system before it makes anything people see, and follows it.
