cat << 'EOF' > README.md
# TankTrouble Tag Mode

Turn **TankTrouble** into a fast-paced **Touch Tag** mini-game—playable both **online with friends** and **locally on one PC**.

Made by **[invincible](https://github.com/invincibletanktrouble/)**.

---

## How the Game Works

No shooting, just pure chase and dodge:

1. **Guns Lock Automatically** – Once a Tag round starts, nobody can fire.
2. **Someone Becomes `IT`** – One player is randomly chosen as **IT** with a **30-second countdown**.
3. **Tag by Touching** – **IT** has to physically bump into another runner's tank (front, side, back, or corner).
4. **3-Second Freeze** – The newly tagged tank freezes for **3 seconds (`FROZEN`)**, giving the old **IT** time to escape before the chase flips.
5. **Timer Runs Out = `OUT`** – If your 30-second **IT** timer hits zero, you are eliminated for the rest of the round. Your tank turns dark and stays in place (with a tiny periodic wiggle so the game doesn't kick you for being AFK).
6. **Last Tank Standing Wins** – The final surviving player gets **`+1W`** on the live scoreboard.
7. **Automatic Next Maze** – When a winner is decided, tanks briefly auto-fire to finish the current TankTrouble round so a fresh maze loads and the next Tag round starts automatically.

---
<img width="3420" height="2138" alt="image" src="https://github.com/user-attachments/assets/c076e00e-657b-461d-9b7e-8980e037542f" />
<img width="3420" height="2138" alt="image" src="https://github.com/user-attachments/assets/bf40a397-97c6-4814-a240-38fadb07773f" />


## Sidebar & Labels Guide

The **TAG MODE** panel sits on the right sidebar directly under the **Join Game** button.

| Badge / Label | Meaning |
| :--- | :--- |
| **`IT`** (Red) | You're **IT**—touch another runner before your 30s timer runs out. |
| **`FRZ`** / **`FROZEN 3s`** (Blue) | Just got tagged—locked in place for 3 seconds while others run away. |
| **`RUN`** (Dark Blue) | Safe runner—stay away from **IT**. |
| **`OUT`** (Black) | Eliminated for this round—wait for the next maze. |
| **`WIN`** (Gold) | Winner of the round. |
| **`0W`, `1W`, `2W`...** | Total Tag Mode wins in the current session/room. |

---


## Online vs. Local Play

* **Online Multiplayer:** At least **2 players** in the same game room need the extension installed with **TAG MODE** switched **ON**. Everything (timers, tags, freezes, and win counts) syncs automatically in real time. Players without the mod—and **Laika**—are automatically ignored.
* **Local Multiplayer:** Works out of the box with **2 or more human players** on the same computer (Laika is excluded).

---

## How to Install (Chrome / Brave / Edge)

1. Click the green **`<> Code`** button at the top of [this repository](https://github.com/invincibletanktrouble/TankTrouble-TagMode) and select **Download ZIP**.
2. Unzip/extract the downloaded folder somewhere safe on your computer.
3. Open your browser's extensions page:
   * **Brave:** `brave://extensions`
   * **Chrome:** `chrome://extensions`
   * **Edge:** `edge://extensions`
4. Turn on **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the extracted folder (the one containing `manifest.json`).
6. Open [tanktrouble.com](https://tanktrouble.com), look under **Join Game** on the right sidebar, and flip **TAG MODE** to **ON**.

---

## Quick FAQ

* **Can I play normal TankTrouble without uninstalling the mod?**  
  Yes. Just flip the **TAG MODE** switch to **OFF** on the right sidebar—guns, controls, and normal gameplay return immediately.
* **Why does the sidebar say `MOD USERS (1/2)`?**  
  You're in an online match, and you're the only one with Tag Mode turned **ON**. Have at least one friend in the same room install it and switch it **ON**.
* **Why do tanks start moving and shooting by themselves after someone wins?**  
  TankTrouble only loads a new maze once a round ends by elimination. The mod briefly triggers end-of-round firing so everyone respawns on a fresh map for the next Tag round.
* **Why does an `OUT` tank twitch slightly every few seconds?**  
  That's built-in anti-AFK protection so TankTrouble doesn't kick eliminated players for inactivity while waiting for the round to finish.

---

## Author

Created by **[invincible](https://github.com/invincibletanktrouble/)**.
EOF

git add README.md
git commit -m "Add README with rules, install guide, and FAQ"
git push
