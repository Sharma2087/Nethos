# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""A release walkthrough captured with synthetic threads in an isolated local profile."""
from figures import checks
from layout import LEFT, W, foot, group, note, shot, start, step


def setup():
    t = start("guided-setup", "Agree on an acceptance test",
              "Two developers are changing sign-in. Before either asks an agent to code, give them one shared example they can check.")
    t = shot(t, "harbor-setup.png", "Harbor is fictional. This setup keeps review with the developer. The test has not run.", width=418, x=(W-418)/2)
    t = step(t, 1, "Choose the checkout and base",
             "Map it under <b>+ New</b> or open your existing project. Choose <b>Coordinate → Project loop → Set up with me</b>. You can skip this and keep using Chats.")
    t = step(t, 2, "Choose who reviews",
             "Start with <b>Code with review</b>. For two tools, <b>Separate agents</b> suggests the other reviewer. Expand <b>First time with this tool?</b> for setup instructions. Sign in with the provider.")
    t = step(t, 3, "Save a draft",
             "Add an example, inspect the suggested command and run the baseline yourself. Choose <b>Apply to draft</b>, enter the goal and select only the API and client threads. Choose <b>Save without starting</b>.")
    note(t, "Check before preview", "A reviewer can use provider allowance and receive scoped evidence. Setup leaves agent files alone. If the baseline fails, investigate it before attributing a failure to either change.")
    foot("guided-setup")


def queue():
    t = start("review-queue", "Which question comes first?",
              "The client engineer needs a header decision. A second question about punctuation can wait, even if both relate to the same feature.")
    t = shot(t, "harbor-pin.png", "This example pins a cache question. The pin changes the order and leaves the question open.")
    t = group(t, "Choose the right decision",
              "Open <b>Coordinate → Threads</b>. A feature link suggests related work. Use <b>Confirm a dependency</b> only when a listed thread needs that exact answer. Use <b>Review next</b> to prioritize a specific question yourself. A new observation can invalidate a dependency.")
    t = group(t, "Check the outcome",
              "Inspect the original conversation and destination before replying. An uncertain receipt calls for checking the conversation before retrying. A delivered decision still needs a test.")
    t = shot(t, "harbor-checklist.png", "The checklist marks one item reviewed. Both questions remain open.")
    t = group(t, "Separate reading from deciding",
              "On Home choose <b>Ask for a widget → Browse templates → Review checklist</b>. Choose <b>Add to Home</b>. Use <b>Hide reviewed</b> to focus. Checkmarks last in this view. Your saved widget remains available on the dashboard.")
    note(t, "Return tomorrow", "Choose <b>Coordinate → Workstreams → Mark reviewed</b>. Next time, open a changed branch, thread, check or ticket to inspect it.")
    foot("review-queue")


def evidence():
    t = start("combined-checks", "Can the old client still sign in?",
              "Git merges the files cleanly. Now test the legacy header on all four versions.")
    t = checks(t)
    t = shot(t, "harbor-combined.png", "In the Harbor simulation, only the combined tree rejects the old header.")
    t = step(t, 1, "Match the candidate",
             "Open <b>Plan → Merge order → Combined checks → Verify checkout</b>. In a clean checkout, run <b>git rev-parse HEAD^{tree}</b> and compare the full ID.")
    t = step(t, 2, "Try a counterexample",
             "Test the old header on both versions. Select <b>Record manual result</b>. For an open finding, <b>Record rerun</b> keeps the input and baseline.")
    t = shot(t, "harbor-reordered.png", "The order changed. Rerun the check on the new combination.", width=383, x=(W-383)/2)
    note(t, "What the team needs to know", "Report the input, revision and owner. Rerun after the fix and verify CI on that commit.")
    foot("combined-checks")


def explorer():
    t = start("widget-editor", "Save a monthly commit view",
              "Choose <b>Ask for a widget → Browse templates → Monthly commit explorer</b>. Check which branch and date window the counts cover.")
    t = shot(t, "harbor-appearance.png", "Choose a month. Under Appearance &amp; interaction, try two hex colors, Glass and Open on. Choose Add to Home.", width=352, x=(W-352)/2)
    t = group(t, "Refine in context",
              "Expand the saved card. Choose <b>Edit</b> to adjust the palette or describe a change to the designer. Check the scope, then choose <b>Save changes</b> or <b>Save a copy</b> for an independent local query with manual refresh.")
    shot(t, "harbor-light-restart.png", "The saved view after restart.", width=278)
    t = group(t, "Read the gaps", "September still shows one commit after restart in light mode. August has a measured zero. An unavailable source needs attention.", x=LEFT+298, width=222)
    group(t, "Get back to the data", "Choose <b>Clear</b> to remove a filter. Check the dates in <b>Source data</b>. If your month has aged out, change <b>Open on</b>.", x=LEFT+298, width=222)
    foot("widget-editor")
