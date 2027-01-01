---
description: Where Catervas keeps your agents, chats and sign-ins, what leaves your computer, and how to back up, restore, export or delete your data.
---

# Your data and backups

## Where Catervas keeps things

Catervas keeps all its data in one folder, `.catervas` in your home folder. This folder holds your agents and their settings, their conversations and their project folders. It also holds your keys and sign-ins, in an encrypted vault. You never need to open this folder, and Catervas never asks you for a file path.

To keep this folder in a different place, for example on another disk, do these steps:

1. Stop Catervas.
2. Move the folder to the new place.
3. In your home folder, put a link named `.catervas` that leads to the folder (`ln -s /path/to/the/folder ~/.catervas`).

Catervas follows the link and continues to record all its data in the folder's real place.

To keep Catervas's folder in a different place, you can also set the `CATERVAS_HOME` environment variable before you start Catervas.

Catervas keeps the key that unlocks the vault apart from the vault. Where your computer has its own password store, the key goes there. This store is the Keychain on a Mac, or the keyring of your desktop on Linux. Where there is no password store, the key stays in a file in Catervas's folder that only you can read. Examples are a server that you reach over ssh, or Windows Subsystem for Linux. If your keyring is locked when Catervas starts, possibly your computer asks for your password first.

When the key is in your keyring, start Catervas from your desktop session. If you start Catervas over ssh or as a background service, possibly Catervas cannot reach the keyring. Then Catervas stops and says so. It does not start without your keys. Unlock the keyring, or start Catervas from the desktop. Then Catervas opens as before.

## What leaves your computer

Your data stays in that folder, but Catervas also contacts other services for its work. For example, what an agent reads goes to the AI model that you chose. Two connections happen without a question to you: once a day, Catervas asks GitHub for the newest release, and it asks GitHub for news of open pull requests. The desktop app also fetches the helper programs of the agent programs that it finds, at its first start, from npm. On Windows, it downloads its own new version from GitHub after you update Catervas. The [privacy policy](https://catervas.com/privacy#computer) lists every connection, what goes out and how to stop it.

## Making a backup

1. In the dashboard, open **Settings** at the foot of the sidebar.
2. Choose **Backups**.
3. Press **Make a backup now**.

Catervas first counts the files. Then a bar shows how much of the backup is ready. You can leave the page and continue to work, because Catervas makes the backup on its own. To end a backup early, press **Stop**. Catervas then removes the unfinished copy.

The same section lists every finished backup with its date and size. This command in a terminal does the same. Run each command on this page in the `Catervas` folder:

```bash
scripts/catervas.sh backup
```

A backup holds these items:

- your agents
- your conversations
- your keys and sign-ins
- the shelf of skills
- each agent's own folder.

You can make a backup while agents work. Catervas makes one backup at a time.

A backup does not include project folders, because they can be large. Also, the code in them belongs in its repository. Push your agents' work before you rely on a backup.

A backup also leaves out the downloads that programs keep in an agent's own folder, such as `.cache` and `.npm`. Programs download these files again when they need them. If you restore a backup, Catervas does not remove the downloads that are there.

Your first two backups are full copies. From the third backup, a file that did not change is not stored again: the new backup shares it with the backup before the last one. As a result, these backups usually take much less room than their size in the list. A new backup never shares a file with the backup right before it. If a place on your disk gets damaged, the other of the two still has a good copy. You can delete any backup, and the others stay whole. The database and your saved keys are copied in full each time.

Caution: Do not change or move files inside a backup. The same file can belong to other backups too, so the change reaches them. If you need a file from a backup, copy it.

Catervas checks the room on your disk before it copies. If the backup would leave less than 1 GB free, Catervas does not start it, and tells you so.

::: warning A backup is as sensitive as Catervas itself
Treat each copy of a backup as you treat a password. A backup contains the key that opens your saved keys and sign-ins. It contains this key even when your computer's password store also keeps the key. As a result, you can restore the backup on its own. Catervas keeps the backup inside its own folder.
:::

## Listing and restoring

To list the backups, run:

```bash
scripts/catervas.sh backups
```

To restore a backup, run:

```bash
scripts/catervas.sh stop
scripts/catervas.sh restore <name>
```

When an update changes how Catervas keeps your data, Catervas first copies its database, and your saved keys and sign-ins. If the new version does not work, Catervas goes back to that copy by itself. An update that does not change this makes no copy, because the earlier version can use your data as it is. An update does not change the folders of your agents, so the copy leaves them out. To put the copy back yourself after a start that failed, run `scripts/catervas.sh restore before-update`. It works only until a version started well, so that it never replaces newer work.

Stop Catervas and its agents before you restore a backup. The **Copy command** button beside each backup in Settings copies its `scripts/catervas.sh restore` command for you.

## Seeing how much data Catervas keeps

In **Settings**, under **Backups**, the section **Data on this computer** shows how much Catervas and your agents keep in Catervas's folder. Each part has its own number:

- **Backups**: the finished backups. A file that several backups share counts one time, so this number can be smaller than the sizes in the list together.
- **Copies from updates**: copies of the database that Catervas made before an update changed it.
- **Conversations and pages**: the database.
- **Downloads of programs**: files that your agents' programs download again when they need them.
- **Agents' own folders**: settings, sign-ins, skills and the programs' own records of each conversation.
- **Project folders**: the work of your agents.
- **Everything else**: pictures, attached files, connectors and logs.

Catervas measures the data when you open the section for the first time. Large project folders take a while. To get new numbers, press **Measure again**.

## Deleting old data

1. In **Settings**, open **Backups** and go to **Delete old data**.
2. Choose **30 days** or **60 days**.
3. Tick what to delete. Each line shows how many things are that old and how much room they take.
4. Press **Delete**. The button shows the whole amount.
5. Read the question, then press **Delete** again.

Warning: You cannot get deleted data back. Make a copy of a backup in another place before you delete it, if you possibly need it.

These things always stay, however old they are:

- the newest backup
- each conversation that waits for you or holds open work
- pages, sheets, whiteboards and design systems
- keys and sign-ins
- project folders.

A conversation counts as old when nobody wrote in it for that long. The records that the agent's program keeps of the conversation go with it. A download counts as old when no file in it was used for that long.

If your Catervas is older than this feature, the database gets smaller at the next start of Catervas, and that start takes a little longer. After that, it gets smaller at once.

## Exporting a workspace to your own storage

A backup stays on your computer, because it holds the key that opens every password and sign-in that Catervas keeps. To keep your own copy of a workspace in a different place, prepare an **export** instead. An export holds the workspace's content. It holds no passwords, keys or sign-ins.

You prepare the export in the workspace's **Settings**, under **General**, in the section **Export**. The export needs storage that works like Amazon S3: Amazon S3 itself, Cloudflare R2, Backblaze or Wasabi. To prepare the export:

1. Give these details of the storage: its address, its region, the bucket, a folder in the bucket and an access key.
2. Choose every day or every week.
3. Choose the time.
4. Choose how many exports to keep (30 unless you change it).

**Export now** makes one export immediately.

Each export is a folder. The name of the folder is the moment that Catervas made the export. The folder holds these items:

- each page as a text file in Markdown, and every earlier version in `pages/history.json`
- each sheet as an Excel file in `sheets/`, as it was at that moment, without its earlier versions
- each design system as a folder in `design-systems/`, with its words, values, code and pictures, without its comments and earlier versions
- each current whiteboard as an SVG file in `whiteboards/`, plus its editable data in `catervas.json`
- the threads that have requests in `threads.md`, with those requests, the state of each request and its results
- the jobs
- the pictures and attached files without changes, and the owner of the workspace in `people.csv`
- `catervas.json`, a copy that Catervas can read back, and `manifest.json`, which lists every file.

Catervas checks that every file arrived before it counts an export as done. If an export fails, Catervas tries it again an hour later. The failure and its reason show in the section **Export** of the workspace's **Settings**. If Catervas misses an export because the computer was off, it makes the export at the next start.

**A passphrase** locks the exports. Nobody can open them without the passphrase, and that includes Catervas. The storage also does not see the name of the workspace, only its random id. Catervas does not keep the passphrase. So if you lose the passphrase, nobody can open the exports. To open a locked export:

1. Copy its folder from your storage onto your computer.
2. Run this command:

```
CATERVAS_EXPORT_PASSPHRASE="your passphrase" catervas unlock-export <folder>
```

The command writes the opened files into a folder beside the export folder. The name of this new folder ends in `-opened`.

## Uninstalling

When you uninstall Catervas, Catervas does not delete its folder.

Warning: Delete `~/.catervas` yourself only when you are sure that you do not need anything in it. Deleting the folder removes Catervas's agents and their data. It removes nothing else on your computer.
