# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The owner uses it first, to make their own short drama series. The plan is to open it to other solo creators once it works for them. The user is one person doing every job: writing, casting, directing takes and exporting. They often review takes on a phone.

## Product Purpose

Short Drama Factory is a hosted control room for making vertical AI short dramas. A person plans a series, makes every shot through hosted models, picks takes and exports finished 9:16 episodes. Success is a finished episode exported without leaving the app, and a second episode that keeps the same cast, voices and places.

## Positioning

- The whole episode lives in one place: cast, memory, shot list, takes and export stay together, so a series stays consistent across episodes.
- People bring their own model keys (OpenRouter, and fal for MAGI-2) and pay model prices directly, with no markup.
- Every run shows its job count and estimated cost before anything is queued, under a monthly budget.
- Each step can run on a different model, and each episode can use a different video model.

## Operating Context

The workflow runs in order: add a key, start a drama, add the cast and memory, write an episode or start its storyboard from uploaded pictures with the script beside each frame, approve shots, make pictures, then videos, voices and lip-sync, add music, export. Generation runs as background jobs that can take minutes, so people queue work and come back to pick takes. The Monitor is the home page and shows what is running, what is waiting, what failed and what it cost.

## Capabilities and Constraints

- Scope is vertical 9:16 serial dramas only, not general video.
- Terms used in the product: drama, episode, shot, take, pick, cast, character sheet, memory (places, props, rules), step.
- Sign-in asks for an email first, then a password.
- No payments or plans exist yet. Sign-up is open, and each studio generates with its own keys.
- Undecided: pricing, team accounts, and whether a shared platform key is ever offered.

## Brand Commitments

- Name: Short Drama Factory.
- The interface opens in a light theme with an amber accent. A dark theme is one switch away and must keep working.
- Wording stays plain: pictures, takes and steps, with no jargon such as nodes or pipelines.

## Evidence on Hand

- One test drama, "The Chairwoman", with a nine-shot episode made locally during the build.
- Before and after boards and the Mobbin reference board in `docs/design/`.
- No customer quotes, usage numbers or pricing exist. Do not invent any.

## Product Principles

1. Show the cost before spending it.
2. One next step leads on every screen.
3. Consistency across episodes comes from saved cast and memory, not from re-describing them.
4. The person keeps the decisions that need taste: approving shots and picking takes.
5. Plain words over tool jargon.

## Accessibility & Inclusion

Every screen must stay usable on a phone.
