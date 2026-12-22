# Archive Canvas prototype

Open archive_canvas.html directly in a browser; no dependencies or network requests.
- Largest / Oldest toggles reorder the blocks. Each rectangle represents an individual synthetic original, with its area proportional to size.
- Protect recent files using the slider. Protected files move to the base of the source cylinder; older eligible files remain in priority order. Individual overrides are available by clicking a block.
- Enter a recovery amount and click the dashed marker; the app selects the shortest whole-file prefix that meets it (or all eligible files if the target is too high).
- Drag within the source cylinder or use the left selection grip / slider to select from the top. Click a block to inspect, include/exclude, or protect it.
- Drag the central arrow onto the destination cylinder, or click it, to plan a copy. Add simulated destinations and review all planned copies. Copying does not free source storage.
- Dataset is simulated, matching measured aggregate video milestones. The file dates and individual IDs/sizes are illustrative; production integration will use the real inventory.
- Run `node tests/test_canvas_model.cjs` from the app directory to check the pure model. Full browser interaction is not yet tested.
