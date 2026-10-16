# Actual Quick relevance and the diversity tradeoff

The actual post-tail q24 QuickSearch result contains four directly relevant passages in ten positions. Its six returned works include only two works supplying direct evidence. The earlier actual q24 run contains three direct passages and two direct works. These are descriptive observations from two real runs with different planner outputs; their difference does not isolate the tail change or establish overall QuickSearch quality.

The question asks about limits on **siRNA** endosomal escape from lipid nanoparticles. The post-tail top ten contain four direct passages, four background passages and two bibliography-only passages. Several highly ranked backgrounds concern mRNA, a different payload, or general carrier design. Generic topical similarity is insufficient for this frozen criterion. One bibliography format is now caught by the subsequent wrapped-reference fix, which was not present in either scored capture.

All sixteen distinct passages in the two top-ten lists have exact-content labels: seven reused after matching question, criterion, object identity and complete content, and nine newly blind-reviewed. New grades are 0/1/2 = 3/6/0. Artifacts and capture hashes are in `../es-experiment/quality-round/quick-q24-observed-comparison/`. This single-question inspection is not the 26-question LocalRetrieval benchmark and cannot support an 80% claim.

## Development-only diversity frontier

A separate offline experiment varies the per-work cap over the same saved reranker pools and scores for all 26 development questions. It makes no API requests, changes no source text or model, and retains ten evaluation positions. Its 329-passage pool contains 326 exact reused labels and three new blind labels.

| Maximum passages per work | Direct / 260 | Strict P@10 | Direct works / question | All works / question | Largest work share |
| --- | ---: | ---: | ---: | ---: | ---: |
| Two | 156 | 60.00% | 4.42 | 7.73 | 20.00% |
| Three | 165 | 63.46% | 4.04 | 6.73 | 28.46% |
| Four | 171 | 65.77% | 3.85 | 6.23 | 33.46% |
| Uncapped | 178 | 68.46% | 3.73 | 5.88 | 41.15% |

The cap has a measured precision/diversity tradeoff. Relaxing it recovers direct passages but reduces the number of direct works on average; it does not solve the 80% objective. For four versus two, the paired query bootstrap estimates +5.77 percentage points, with an exploratory 95% interval of +1.92 to +10.00 points. This reused development set does not establish performance on new questions.

These are work-record counts, not a guarantee of distinct DOI-level sources or independent experiments. The frozen pools predate the final media/reference filters and differ from actual QuickSearch candidate acquisition. Artifacts: `../es-experiment/quality-round/fixed-dev-diversity-frontier/`. The current application cap remains two while the independent index experiment measures eligibility/body-field effects; changing the cap simultaneously would confound that comparison.
