# @weld/core

Domain rules of Weld Review as pure functions. Definitions are D4-D12 in `docs/spec.md`.

## evaluateWeld

1. List the expected ticks: multiples of the sample interval from `arcStartExcludeMs` to
   `durationMs - arcEndExcludeMs`, both ends included.
2. Put each sample on its nearest tick (half rounds up). Samples on other ticks are not evaluated.
3. Note per tick the state and, per measured parameter, the reading. A missing state is steady only for a
   source that never reports states; otherwise it is unknown, and so is the tick. Two different values with
   the same timestamp mark a conflict. A conflict of states discards the tick for every parameter. So does a
   stretch of `minExcursionMs` or longer in which the samples name other states than the declared timeline;
   only a sample that agrees with the timeline ends such a stretch.
4. A tick is valid for a parameter when it has a reading and no conflict. When two timestamps fall into one
   tick, the worse reading counts.
5. Join consecutive valid ticks outside the window of their state into runs. A run is an excursion when
   `(ticks - 1) x interval` reaches `minExcursionMs`. The parameter is also out of window when more than
   `maxOutsidePct` of its valid ticks are outside, provided that together they would make an excursion.
6. With neither, look in this order for: a sample interval longer than `minExcursionMs`; a sample more than
   one interval after the declared end; a state without a window; a conflict; a run of unknown or outside
   ticks, with at least one unknown, long enough to hold an excursion; coverage below `minCoveragePct`. The
   first one found makes the parameter `not_verifiable`.
7. The weld takes the worst status of the measured parameters. With none measured it is `not_verifiable`.

The work is linear in samples plus ticks; with a declared timeline, each timestamp is also looked up in its
spans. Samples that arrive out of order are sorted first.

## downsampleMinMax

A series that fits is returned as is. Otherwise the time span is cut into equal slices, and each slice keeps
its lowest and highest reading, or null when it has none. `t` must be ascending.

## Criteria and tests

Test names start with the criterion ID; `vitest run -t AC2.4` selects them.

| Criterion | Example test name                                                                      |
| --------- | -------------------------------------------------------------------------------------- |
| AC2.1     | a run of exactly minExcursionMs is out of window                                       |
| AC2.2     | readings in the start and end exclusions never create an excursion                     |
| AC2.3     | tack and gap samples are compared with their own window                                |
| AC2.4     | a gap long enough to hide an excursion is not verifiable                               |
| AC2.5     | a conflicting tick is not verifiable                                                   |
| AC2.6     | a state without a window is not verifiable                                             |
| AC2.7     | an excursion in a record with gaps, conflicts and missing windows is out of window     |
| AC2.8     | an unmeasured parameter is not in scope and leaves the status unchanged                |
| AC2.9     | the thresholds of the given rule decide the result (storage is tested by the database) |
| AC2.10    | out-of-window readings joined by unknown ticks are a telemetry gap                     |
| AC2.11    | many short deviations that add up are out of window                                    |
| AC2.12    | a sample clock that runs slightly fast is not a conflict                               |
| AC2.13    | a state lost by a source that reports states is unknown, not steady                    |
| AC2.14    | samples further apart than the shortest excursion are not verifiable                   |
| AC2.15    | every place that cannot be verified is reported, not only the first reason             |
| AC2.16    | samples that miss a declared tack are a conflict for as long as they miss it           |
| AC3.2     | a one-sample spike is the max of some bucket at every bucket count                     |
| AC5.3     | gives the same text whatever the order and however often a reading arrived             |
