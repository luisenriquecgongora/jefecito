# Changelog

## [0.19.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.18.0...v0.19.0) (2026-12-17)


### Features

* **ui:** moving parcels show the ticket's object ([157d0fe](https://github.com/luisenriquecgongora/jefecito/commit/157d0fe4560d0202e85acf4d73c8e951ece06a04))
* **ui:** objects moving to the conveyors are the tickets' own ([5f4b27f](https://github.com/luisenriquecgongora/jefecito/commit/5f4b27f012519ac82375e4a72a9222cf60ed5408))

## [0.18.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.17.1...v0.18.0) (2026-12-17)


### Features

* **cli:** period list and period current ([2d6b414](https://github.com/luisenriquecgongora/jefecito/commit/2d6b4144518c6f1b0015b7a9fe69bd7f7be96e9b))
* **db:** plan periods with goals and tickets ([f706264](https://github.com/luisenriquecgongora/jefecito/commit/f706264273871d50483ae81f8403c468b5098036))
* **ui:** Boards | Calendar toggle with program calendar ([2037d1c](https://github.com/luisenriquecgongora/jefecito/commit/2037d1cc3806429b80bf9d9a376c156bd568b104))
* **ui:** calendar layout helpers and period API ([faa358b](https://github.com/luisenriquecgongora/jefecito/commit/faa358b42eaf6fe2d73dc183e0a46bb47c9ae574))
* **ui:** program calendar beside the boards (JEF-1ADA75B0) ([9d70975](https://github.com/luisenriquecgongora/jefecito/commit/9d70975503f133031d920c38026d29dddefceed4))


### Bug Fixes

* **ui:** HQ 3D count is this board's workers ([93e5ab8](https://github.com/luisenriquecgongora/jefecito/commit/93e5ab8001b6904f537f7ef0961d80cbefc5720e))
* **ui:** HQ 3D rail count shows this board's workers ([613c545](https://github.com/luisenriquecgongora/jefecito/commit/613c545ee637b7972ba88bed9eadf1a6f9d7fe8d))

## [0.17.1](https://github.com/luisenriquecgongora/jefecito/compare/v0.17.0...v0.17.1) (2026-12-17)


### Bug Fixes

* **api:** gate decisions only in the app ([f2a4e1d](https://github.com/luisenriquecgongora/jefecito/commit/f2a4e1d6dee019478bc79fa8d7c9d48d69b0f5c4))
* gate decisions only in the app (agents can't approve their own merge) ([2979f7c](https://github.com/luisenriquecgongora/jefecito/commit/2979f7c08c5f8400b476b029b1788278fd217db7))
* **ui:** conveyors move only for repos with tickets in them ([51b6e04](https://github.com/luisenriquecgongora/jefecito/commit/51b6e047fdc72335fa5a5cfd034208790ebd05c9))
* **ui:** idle conveyors stand still ([b0bd377](https://github.com/luisenriquecgongora/jefecito/commit/b0bd377c28b4443528bcc0f85aa05af607d772cb))

## [0.17.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.16.0...v0.17.0) (2026-12-17)


### Features

* [JEF-DE7CC609] column agents patrol their stage row in the factory ([1855b40](https://github.com/luisenriquecgongora/jefecito/commit/1855b40567d4a200505832ac6dbfb6f95094518d))
* [JEF-DE7CC609] column panel: review and merge a whole board column from one terminal ([3bfad7d](https://github.com/luisenriquecgongora/jefecito/commit/3bfad7de47b0973af12d236d90834a9549fbb98a))
* **cli:** [JEF-DE7CC609] list and next skip column tickets ([8b72607](https://github.com/luisenriquecgongora/jefecito/commit/8b72607e821fef5d5b1d5e271b64a487f4c75038))
* **db:** [JEF-DE7CC609] hidden column tickets for column terminals ([8e45cc5](https://github.com/luisenriquecgongora/jefecito/commit/8e45cc5d999f0f9b0e6e6c8de9dee04171a17803))
* **db:** [JEF-DE7CC609] list a board's column terminals ([9347a14](https://github.com/luisenriquecgongora/jefecito/commit/9347a1473053e5e71eb2b59c48214c201dbd00aa))
* **ui:** [JEF-DE7CC609] column agents patrol their stage in the factory ([66cb11f](https://github.com/luisenriquecgongora/jefecito/commit/66cb11f7c9cf77537cc8144ff22f5e28ac095ec0))
* **ui:** [JEF-DE7CC609] column panel with gates and terminal ([c7ac172](https://github.com/luisenriquecgongora/jefecito/commit/c7ac17261500b088604000e8297438d7cbb33964))
* **ui:** [JEF-DE7CC609] column summary and column agent brief ([c0d5c23](https://github.com/luisenriquecgongora/jefecito/commit/c0d5c23221e6ca50976350c0a3e0c8dbfe645758))


### Bug Fixes

* **ui:** wrap the board header instead of overflowing ([51299e5](https://github.com/luisenriquecgongora/jefecito/commit/51299e57b7ff858ea10ae9639e2e8f408562b99f))
* **ui:** wrap the board header instead of overflowing onto the ticket panel ([28b2e5b](https://github.com/luisenriquecgongora/jefecito/commit/28b2e5bb9f15211af14ed332bd560d290ef1c412))

## [0.16.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.15.2...v0.16.0) (2026-12-17)


### Features

* [JEF-7B21F57D] basement: stairs, Underground, Trash room, server room ([e1ee7fd](https://github.com/luisenriquecgongora/jefecito/commit/e1ee7fda8a864f4e8dc9f639db3574b4f0368149))
* [JEF-7B21F57D] click a factory belt to see the repo's branch tree ([6b03a8d](https://github.com/luisenriquecgongora/jefecito/commit/6b03a8dbb906bf8c20a377978699b626e64fbd8b))
* [JEF-7B21F57D] join the factory to the office floor ([0ffba89](https://github.com/luisenriquecgongora/jefecito/commit/0ffba892889115c97df693a320d55f319e303be8))
* [JEF-7B21F57D] outside: street, park, police station, university, post office ([101c6d9](https://github.com/luisenriquecgongora/jefecito/commit/101c6d98b79175d0955adbbc64a5018a7c5eb4f1))
* [JEF-7B21F57D] Research lab + curiosity switch (off by default, proposals only) ([2d677a9](https://github.com/luisenriquecgongora/jefecito/commit/2d677a9b1502958262e11eb6cdd69a48bdfa36b6))
* [JEF-7B21F57D] ticket steps as a node flow ([8f0523d](https://github.com/luisenriquecgongora/jefecito/commit/8f0523d910d869e0f44fff4d6c0c3564cb9f5a71))
* [JEF-7B21F57D] Trash room: restore deleted tickets ([a11413a](https://github.com/luisenriquecgongora/jefecito/commit/a11413ae4f5d85eb892e050735f33f284a5b1348))
* [JEF-7B21F57D] Underground: hidden boards for private projects ([6ff9591](https://github.com/luisenriquecgongora/jefecito/commit/6ff95913256d49764841c50ffa27745c33837bf1))
* add persistent right-side Global Priority Board across all boards ([6df7018](https://github.com/luisenriquecgongora/jefecito/commit/6df701828af8e6906812c117da32c16c5611a403))
* **cli:** [JEF-7B21F57D] add jefecito step for ticket steps ([1466cf5](https://github.com/luisenriquecgongora/jefecito/commit/1466cf53002dd09427fbdcb45f5fcb41844b379f))
* **cli:** [JEF-7B21F57D] jefecito project hide and unhide ([57b2808](https://github.com/luisenriquecgongora/jefecito/commit/57b28084b163351623378208481cf006ef6d43a7))
* **cli:** [JEF-7B21F57D] jefecito propose; next skips proposals ([e0a564a](https://github.com/luisenriquecgongora/jefecito/commit/e0a564af9545fb1a543f2aff865fb28bae583100))
* **cli:** [JEF-7B21F57D] jefecito trash list and restore ([58b366c](https://github.com/luisenriquecgongora/jefecito/commit/58b366c15f4292e48f36245a177efea15fda9011))
* **cli:** [JEF-B56FBEC4] plan --reason, --amend, --new-version ([ef1a51a](https://github.com/luisenriquecgongora/jefecito/commit/ef1a51adaa784e5b73a628c65e2bdb1c267cddd7))
* **cli:** add jefecito priority CLI commands and architecture docs ([c6d4ab5](https://github.com/luisenriquecgongora/jefecito/commit/c6d4ab5ae44f4f93f2ebd5a2e95e9c7fa5e53210))
* **db:** [JEF-7B21F57D] add ordered steps to tickets ([c8725cd](https://github.com/luisenriquecgongora/jefecito/commit/c8725cdb88bc3e50df7e526faef49194066c3274))
* **db:** [JEF-7B21F57D] curiosity switch and research proposals ([0e4c0dd](https://github.com/luisenriquecgongora/jefecito/commit/0e4c0dd62c6f8ca9bb07c373bb86af4608c8d009))
* **db:** [JEF-7B21F57D] deleting moves a ticket to the Trash ([a84dc1a](https://github.com/luisenriquecgongora/jefecito/commit/a84dc1abe0441618f93f6f136093eabe47c85e2b))
* **db:** [JEF-7B21F57D] hidden flag for Underground boards ([8d86426](https://github.com/luisenriquecgongora/jefecito/commit/8d864265661f3c3061b61005e771cbd3936fb882))
* **db:** [JEF-B56FBEC4] keep every plan save as a version ([3787e1c](https://github.com/luisenriquecgongora/jefecito/commit/3787e1c365958683e73e903d21912ff805c9851d))
* **db:** add plan highlight comments storage, api, and cli ([f98642f](https://github.com/luisenriquecgongora/jefecito/commit/f98642fd98faf3e1b5197dd380883b994b6a0e77))
* **db:** persist assigned harness and local model on tasks ([30821c9](https://github.com/luisenriquecgongora/jefecito/commit/30821c96fa58cd167c54a3b8c22e1059473db926))
* **db:** persist board column order for tickets ([278699d](https://github.com/luisenriquecgongora/jefecito/commit/278699d7b2ef6a5a2ded4c858acdcf5b53baa9dd))
* plan versions and amendments (Plan 1/2/3, Amend 1.1, diff) ([f1e73f1](https://github.com/luisenriquecgongora/jefecito/commit/f1e73f13facbc30a71bf0ec84b498c32338054e6))
* **tauri:** [JEF-7B21F57D] expose ticket steps over IPC and HTTP ([e6b6d1f](https://github.com/luisenriquecgongora/jefecito/commit/e6b6d1f1857ae59232ed85f3c1431a05464e58fe))
* **tauri:** [JEF-7B21F57D] list a repo's branches against its trunk ([7dfbcc4](https://github.com/luisenriquecgongora/jefecito/commit/7dfbcc4952ade57c287d31d43553a319e163355d))
* **tauri:** [JEF-7B21F57D] security alerts and project skills ([a2e5bc3](https://github.com/luisenriquecgongora/jefecito/commit/a2e5bc324d8cd9e5b44dc1db9d88be7e4d5da273))
* **tauri:** [JEF-7B21F57D] system_health for the server room ([e91e0c2](https://github.com/luisenriquecgongora/jefecito/commit/e91e0c2fb0687081ecaf0712ac2c53a3f0bd50c1))
* **tauri:** [JEF-7B21F57D] trash commands and API routes ([2d03566](https://github.com/luisenriquecgongora/jefecito/commit/2d03566e7715d41dfe24a1dd7bf49ff4e534861f))
* **tauri:** [JEF-B56FBEC4] plan versions in commands and API ([562577d](https://github.com/luisenriquecgongora/jefecito/commit/562577d5e8e265fe47f2e338b9d5caae8484cd3a))
* **tauri:** add Emiliano model hub and local explain backend ([8b8345f](https://github.com/luisenriquecgongora/jefecito/commit/8b8345f3eb27d1668d3bd43a82efa26eac00637b))
* **tauri:** add priority_goals and priority_items SQLite tables and IPC ([9313f51](https://github.com/luisenriquecgongora/jefecito/commit/9313f51ba46d72c8b63584e44b69a8acf22947c2))
* **tauri:** detect active child commands and tool lines ([2ca43f8](https://github.com/luisenriquecgongora/jefecito/commit/2ca43f8081799401c46717e5b5db70e3894d9ba1))
* **tauri:** expose local models and local/cloud matrix parity ([fc47350](https://github.com/luisenriquecgongora/jefecito/commit/fc473506e534abdd40a4d85b803a314018fe7088))
* **ui:** [JEF-7B21F57D] add branch tree model and belt hit test ([751ce3c](https://github.com/luisenriquecgongora/jefecito/commit/751ce3c8b7a645fed160b8c94d8ba2a9e3a94363))
* **ui:** [JEF-7B21F57D] add step types, IPC wrappers and helpers ([de3a354](https://github.com/luisenriquecgongora/jefecito/commit/de3a354c22b419860fb330fdc593ef1f0920dcc0))
* **ui:** [JEF-7B21F57D] basement layout and server lights ([853a3b3](https://github.com/luisenriquecgongora/jefecito/commit/853a3b3bc38e2ce3453616aab4124c57d35ab951))
* **ui:** [JEF-7B21F57D] basement under the office floor ([4586c6b](https://github.com/luisenriquecgongora/jefecito/commit/4586c6be50c26056aba1b06dc237b5220914f19f))
* **ui:** [JEF-7B21F57D] hide boards in the Underground ([a9e28ac](https://github.com/luisenriquecgongora/jefecito/commit/a9e28ac96c253240343d5a3ec150de4d05f3e7c7))
* **ui:** [JEF-7B21F57D] join the factory to the office ([ee66c7c](https://github.com/luisenriquecgongora/jefecito/commit/ee66c7ce5ea263f5320d8c4a55066830743a8820))
* **ui:** [JEF-7B21F57D] open a repo's branch tree from its belt ([eb50499](https://github.com/luisenriquecgongora/jefecito/commit/eb50499d492d20dc76fa8164ef96fce75a884f82))
* **ui:** [JEF-7B21F57D] outside layout, parcels, police, skills ([d19813f](https://github.com/luisenriquecgongora/jefecito/commit/d19813fe4d36dc6acae39419e6f9190f3aefa68d))
* **ui:** [JEF-7B21F57D] research lab and panel in the office ([1ef1acd](https://github.com/luisenriquecgongora/jefecito/commit/1ef1acd919351ac4c46d306d1a03c71723f0f6e8))
* **ui:** [JEF-7B21F57D] research lab lot, curiosity brief rule ([8217f33](https://github.com/luisenriquecgongora/jefecito/commit/8217f33ad4d48173e68e6a338fd948e2101cc3bc))
* **ui:** [JEF-7B21F57D] show ticket steps as a node flow ([161f45d](https://github.com/luisenriquecgongora/jefecito/commit/161f45dbb4da04850258615875ce83b174934584))
* **ui:** [JEF-7B21F57D] street, park and town buildings outside ([997ce13](https://github.com/luisenriquecgongora/jefecito/commit/997ce134991706c14c521d27a41190e7c43bbb59))
* **ui:** [JEF-7B21F57D] tell agents to work through ticket steps ([06870e2](https://github.com/luisenriquecgongora/jefecito/commit/06870e282917fefc5f72d5d9bb554335880ad146))
* **ui:** [JEF-7B21F57D] trash API bindings and helpers ([885a57a](https://github.com/luisenriquecgongora/jefecito/commit/885a57aa8e5be274e5889291db84440645eb6ab4))
* **ui:** [JEF-7B21F57D] Trash panel to restore deleted tickets ([29d7a32](https://github.com/luisenriquecgongora/jefecito/commit/29d7a321a7dfc9e7a9ff5813f1e8bc446907a036))
* **ui:** [JEF-7B21F57D] Underground board filter and binding ([7ec1c71](https://github.com/luisenriquecgongora/jefecito/commit/7ec1c7136f55598e6af12fb943a82f930f1fceae))
* **ui:** [JEF-B56FBEC4] ask agents why each plan changed ([668dc98](https://github.com/luisenriquecgongora/jefecito/commit/668dc98a013914ae44b808ffc02881b7d86f2c73))
* **ui:** [JEF-B56FBEC4] group plan versions and diff them ([b3f51d1](https://github.com/luisenriquecgongora/jefecito/commit/b3f51d1736cc22509852a6b814a5774b9287de48))
* **ui:** [JEF-B56FBEC4] Plan 1/2/3 subtabs with amendments ([27ddb56](https://github.com/luisenriquecgongora/jefecito/commit/27ddb563374ebb40716952dbc8c450081480a7ee))
* **ui:** a voxel object for every ticket ([5e80619](https://github.com/luisenriquecgongora/jefecito/commit/5e8061967bdf1c0e89bd693fe353d0ef245f2614))
* **ui:** add 2.5D isometric pixel agent office and HQ building ([2c2352d](https://github.com/luisenriquecgongora/jefecito/commit/2c2352d4982fe8fac388c23383a15d411fc4c442))
* **ui:** add diverse task-adaptive interactive 3D personas ([84b6e56](https://github.com/luisenriquecgongora/jefecito/commit/84b6e56c8490429ef446eb0a5f894ae9dc9e6264))
* **ui:** add doorway/lounge walks, Done stars, and Factory box deliveries ([b9761e6](https://github.com/luisenriquecgongora/jefecito/commit/b9761e6d068110ff66146c6525d056eb77bde17b))
* **ui:** add inline highlight comments on fullscreen plan view ([678d823](https://github.com/luisenriquecgongora/jefecito/commit/678d82314d9977028ad239923be9f2d8edee07a3))
* **ui:** add isometric pixel office layout and renderer ([be4ac45](https://github.com/luisenriquecgongora/jefecito/commit/be4ac455f8446af518d7cc37a6d1069e3a25babc))
* **ui:** add light and dark theme mode ([c83eba6](https://github.com/luisenriquecgongora/jefecito/commit/c83eba60c28d165cb24b1c9c1d6b29195b793716))
* **ui:** add Live time-of-day theme and inline ticket title editing ([3d5b468](https://github.com/luisenriquecgongora/jefecito/commit/3d5b4686f53a1873e37d683388d98bf49b602895))
* **ui:** add Move to board to the card menu ([4e24396](https://github.com/luisenriquecgongora/jefecito/commit/4e243966f6e44376fc988aea7c1c535079eaa946))
* **ui:** add persistent right-side Global Priority Board with forced ranking and goals ([ddca061](https://github.com/luisenriquecgongora/jefecito/commit/ddca061f7a6398508a99fa214f7c36ed967287d3))
* **ui:** add Web Audio chimes and What is this explainer ([ff09ae7](https://github.com/luisenriquecgongora/jefecito/commit/ff09ae7659e97807aedd2c6c1cfa24935034257b))
* **ui:** add worker notification bubbles and factory state ([d7e01ad](https://github.com/luisenriquecgongora/jefecito/commit/d7e01ad52a38405ff6fd13d4255c7067a1049595))
* **ui:** animate worker actions and live speech bubbles ([781da4f](https://github.com/luisenriquecgongora/jefecito/commit/781da4fac4aa7702e189bcb4cb07566d2fe1154c))
* **ui:** assign permanent desks and keep unarchived Done tickets resting ([f6764e5](https://github.com/luisenriquecgongora/jefecito/commit/f6764e504116025ece00dd415d17351efddde1ba))
* **ui:** chill & game room layout and seating ([1c17eaa](https://github.com/luisenriquecgongora/jefecito/commit/1c17eaaf2d898439d6f5f444df6563703a539d9e))
* **ui:** chill & game room on every office floor ([3af2bd3](https://github.com/luisenriquecgongora/jefecito/commit/3af2bd34829ef737ce71981664d50ca4f7891b16))
* **ui:** diverse 3D personas, Web Audio chimes, Emiliano hub, and What is this explainer ([f9d048c](https://github.com/luisenriquecgongora/jefecito/commit/f9d048c192342471b73e8742a5a2daeb01075167))
* **ui:** drag the Priority Board's edge to resize it ([b961c61](https://github.com/luisenriquecgongora/jefecito/commit/b961c61cf99514b6f4d24497931bce6b882c6f35))
* **ui:** drag the Priority Board's edge to resize it ([a7e83ac](https://github.com/luisenriquecgongora/jefecito/commit/a7e83ac8a172a4c9dea49a57406f8be6513c58b1))
* **ui:** draw the floor's own object for each ticket ([f850566](https://github.com/luisenriquecgongora/jefecito/commit/f850566b730d8c19cdf501dc43917a5d18798d16))
* **ui:** elevator rules for tickets changing board ([aff077d](https://github.com/luisenriquecgongora/jefecito/commit/aff077d271f97696275ae75c4da0740423dd97d2))
* **ui:** Emiliano local harness, worker notification bubbles, and 3D Factory lines ([5c8670f](https://github.com/luisenriquecgongora/jefecito/commit/5c8670f1e005e0f31c51b5f9a349d9d06e471bdb))
* **ui:** highlight and comment on plans in fullscreen ([4f4c147](https://github.com/luisenriquecgongora/jefecito/commit/4f4c14762c7a1216127751939533115b7d73ea3d))
* **ui:** match desks and belt boxes by object ([4e552b0](https://github.com/luisenriquecgongora/jefecito/commit/4e552b09af7cc94b0376e2cc2178258a6bc45b57))
* **ui:** match desks and belt boxes by object ([7b9a1aa](https://github.com/luisenriquecgongora/jefecito/commit/7b9a1aa2187ca711a00c4f9725bb430b9d35c576))
* **ui:** move theme toggle to top project-tabs bar ([a6fff90](https://github.com/luisenriquecgongora/jefecito/commit/a6fff90f01c043af0d3cc2ab21ee4b45e9da15f1))
* **ui:** office pet behaviour ([f1abce0](https://github.com/luisenriquecgongora/jefecito/commit/f1abce0a81ee8caa598bc564855b8e0dd7b2d42c))
* **ui:** office pets and windows onto the street ([7b472f9](https://github.com/luisenriquecgongora/jefecito/commit/7b472f93aca65cf405f31f244f7fa8734d45cfcb))
* **ui:** one object per ticket on each floor ([af1d55b](https://github.com/luisenriquecgongora/jefecito/commit/af1d55bc99ae12d2e30320a7df4265f36ed958b9))
* **ui:** one object per ticket on each floor ([768bcc4](https://github.com/luisenriquecgongora/jefecito/commit/768bcc48e3a715f9a97e3cee0a76ea8983eb0c64))
* **ui:** permanent desks, Done stars, Kitchen/Arcade lounge, Factory deliveries & per-repo clouds ([ecf848c](https://github.com/luisenriquecgongora/jefecito/commit/ecf848c76faa8f3767f8446d27eead6731acc6cd))
* **ui:** pets and street windows in the office ([189f795](https://github.com/luisenriquecgongora/jefecito/commit/189f7957751073aba35daba8fcd8c165a26d6ab6))
* **ui:** puffy 3D clouds, walking desk transitions, clamped tooltips, and steady zoom ([ac9a597](https://github.com/luisenriquecgongora/jefecito/commit/ac9a597305f71e286020080b6056980ad42d9887))
* **ui:** rename a project by double-clicking its tab ([d57ea91](https://github.com/luisenriquecgongora/jefecito/commit/d57ea91d159acb5428d5241e6ed784b743d166ac))
* **ui:** reorder cards within board columns ([ecca793](https://github.com/luisenriquecgongora/jefecito/commit/ecca793329d40b415c8361e56206956fc7725dc5))
* **ui:** reorder ticket cards within board columns (JEF-2399FC13) ([c331448](https://github.com/luisenriquecgongora/jefecito/commit/c331448337ec89887b59bc8f2c166090454e9147))
* **ui:** ride the elevator when a ticket changes board ([7b51d33](https://github.com/luisenriquecgongora/jefecito/commit/7b51d338daac0c6e10b0a397074de8e1d01f6a50))
* **ui:** ride the elevator when a ticket changes board ([81ce24f](https://github.com/luisenriquecgongora/jefecito/commit/81ce24f9dc0c43a4329b6aae488a368bff2a2a91))
* **ui:** scope git history, bundle CLI shim, add light/dark theme ([20de83a](https://github.com/luisenriquecgongora/jefecito/commit/20de83a83cfc77f15bb75dcc224a139d3116d00f))
* **ui:** style each ticket's factory tracks with distinct line patterns ([54e23aa](https://github.com/luisenriquecgongora/jefecito/commit/54e23aab31e703555d5f67ec0ceb78ac2d7fdcd0))
* **ui:** style each ticket's factory tracks with distinct line patterns ([96dda03](https://github.com/luisenriquecgongora/jefecito/commit/96dda03c5853411e66237227552faeddd5c6851c))
* **ui:** surface live worker commands and animated action bubbles in Office 3D ([98aabb9](https://github.com/luisenriquecgongora/jefecito/commit/98aabb9d6000e90fe3ea467405e2409540cd0fcb))
* **ui:** tab rename, Move to board, epic moves keep subtasks ([13c5427](https://github.com/luisenriquecgongora/jefecito/commit/13c5427491b0135c32a7bc66d70b4080895460b5))
* **ui:** top-strip theme toggle and smooth single-floor Office 3D ([7cf4738](https://github.com/luisenriquecgongora/jefecito/commit/7cf4738a2943915e50b7f30aa61c98dab897d9fe))
* **ui:** unified 3D office-factory floors, 3D clouds, Live theme, and UX fixes ([0e9e8be](https://github.com/luisenriquecgongora/jefecito/commit/0e9e8bed35071a772770877f883f3c8b79fb3c6f))
* **ui:** unify 3D office with factory lines, 3D clouds, and head thumbnails ([a98fdef](https://github.com/luisenriquecgongora/jefecito/commit/a98fdef409653c843598655198b7eb7f3cd740ec))
* **ui:** wire Emiliano local harness and ticket routing ([6634666](https://github.com/luisenriquecgongora/jefecito/commit/663466607075f0826064c3a898a4d451ab02c6c5))
* **ui:** wire factory lines, screenshot previews, and routing ([384f1f2](https://github.com/luisenriquecgongora/jefecito/commit/384f1f218f1d70091698499d7c44717962cef263))
* **ui:** wire office floor and hq building views ([4c3ad23](https://github.com/luisenriquecgongora/jefecito/commit/4c3ad2311d8d84e3908953674773c4c0dc41bbe5))
* **ui:** wire plan review comments and terminal handoff ([1dfd574](https://github.com/luisenriquecgongora/jefecito/commit/1dfd574cf4f2df7c06d92dd3db03610519b61f8a))
* **ui:** wire Priority Board dock, ticket pinning, and styles into App ([ba16c30](https://github.com/luisenriquecgongora/jefecito/commit/ba16c3084dbd957a786fa290245ec7292da563c0))
* **ui:** workers take breaks in the chill & game room ([897fdb8](https://github.com/luisenriquecgongora/jefecito/commit/897fdb8926e534874df623a6941effb2e2f07d33))


### Bug Fixes

* **db:** move an epic's subtree with it across projects ([6ab929a](https://github.com/luisenriquecgongora/jefecito/commit/6ab929ab535184c080715e746ac927749f07ffed))
* **git-history:** scope ticket git log to branch and ticket id ([7499338](https://github.com/luisenriquecgongora/jefecito/commit/7499338cee89aa6d1dcfbf1ca99a55ef41da4513))
* **tauri:** [JEF-8B141A11] preserve TUI modes and async writes ([b519298](https://github.com/luisenriquecgongora/jefecito/commit/b5192988af76749701c628d526a58c7764644e02))
* **tauri:** expose jefecito cli shim and tune agy exit ([19c4f57](https://github.com/luisenriquecgongora/jefecito/commit/19c4f570df446df34332fbc7b3519c5d644105d0))
* **tauri:** let Emiliano start from the terminal ([2aace2b](https://github.com/luisenriquecgongora/jefecito/commit/2aace2b0857bfe198f604cf69fb45f0be0882090))
* **tauri:** let Emiliano start from the terminal ([e700840](https://github.com/luisenriquecgongora/jefecito/commit/e700840ef5d818d2823b73b306a71c53b885861d))
* **ui:** [JEF-8B141A11] fix wheel scrolling for OpenCode and mouse-capture TUIs ([5cbad19](https://github.com/luisenriquecgongora/jefecito/commit/5cbad195f7aa41fc16bcb7e12198eb904881979a))
* **ui:** [JEF-8B141A11] fix wheel scrolling in mouse-capture TUIs ([a8be01a](https://github.com/luisenriquecgongora/jefecito/commit/a8be01a4113371767961c73e4ea65b2925e765c6))
* **ui:** add modal scrollbars and sticky footer to New task dialog ([7dfd647](https://github.com/luisenriquecgongora/jefecito/commit/7dfd6474a74674ec285220be9fd7eae55d5842e0))
* **ui:** add modal scrollbars and sticky footer to New task dialog ([7a9e4ab](https://github.com/luisenriquecgongora/jefecito/commit/7a9e4abcd64dced1ecca6f800db3179a3472a538))
* **ui:** archived lounge zone, exclude To Do desks, and walk on top of factory floor ([b37a9bd](https://github.com/luisenriquecgongora/jefecito/commit/b37a9bdede74c6b057228e2b48c74565a95b47d1))
* **ui:** Fresh brief for new tickets; Terminal clears new update ([a79cc56](https://github.com/luisenriquecgongora/jefecito/commit/a79cc564e005a9f7bc69428dfa8cda52d1173980))
* **ui:** keep plan tab enabled in solo preset ([361dada](https://github.com/luisenriquecgongora/jefecito/commit/361dada9a5279052ac46c3d4cbaf770bbf2787fc))
* **ui:** keep plan tab enabled in solo preset ([3e97667](https://github.com/luisenriquecgongora/jefecito/commit/3e97667759f6852c9fff263880d9181bcd5df8bb))
* **ui:** keep the Plan tab on the ticket that is open ([5422631](https://github.com/luisenriquecgongora/jefecito/commit/5422631dfb8aecfdb3e7361bcb6f7cd1fa1872f5))
* **ui:** keep the Plan tab on the ticket that is open ([337664e](https://github.com/luisenriquecgongora/jefecito/commit/337664e56193a47216a1f39773af0cbecb5e14cf))
* **ui:** link tickets created from the New task dialog to an epic ([03963dd](https://github.com/luisenriquecgongora/jefecito/commit/03963dd0664afed5b96953c84c0f441ce4c414c7))
* **ui:** move archived tickets to lounge and exclude queued To Do desks ([dc228a2](https://github.com/luisenriquecgongora/jefecito/commit/dc228a21641f1112c10bb3058059896035ae341c))
* **ui:** multiline title textarea, puffy 3D clouds, walking workers, crate clicks & steady zoom ([ee5f07a](https://github.com/luisenriquecgongora/jefecito/commit/ee5f07a53ea5f4be7cf7927367d689a10352e898))
* **ui:** never send another ticket's brief as this one's ([2454f76](https://github.com/luisenriquecgongora/jefecito/commit/2454f7633e5cfcc0b712d82cf26a640888b2dae0))
* **ui:** never send another ticket's brief as this one's ([a804fb4](https://github.com/luisenriquecgongora/jefecito/commit/a804fb408b8b3f5bcfac9c3076941f7c9933ebb8))
* **ui:** opening the Terminal clears "new update" ([2a848a5](https://github.com/luisenriquecgongora/jefecito/commit/2a848a586ca39dc15be27dec7b29f92c22e7b33a))
* **ui:** prevent accidental image dragging on ticket screenshots ([02e9314](https://github.com/luisenriquecgongora/jefecito/commit/02e9314a68f9f197e4d6d248f7d13cd5aea3ba33))
* **ui:** render lounge guests and draw factory-walking workers on top of floor ([abfbdcd](https://github.com/luisenriquecgongora/jefecito/commit/abfbdcd96658b22971219fb6929c24780ecf07f1))
* **ui:** render only real per-repo stages and production clouds ([1d50c99](https://github.com/luisenriquecgongora/jefecito/commit/1d50c99a6f668f59f92448194518db10a345159f))
* **ui:** route feeder lines through open aisles and clear bubble overlaps ([31c7ffc](https://github.com/luisenriquecgongora/jefecito/commit/31c7ffc2b35a18c976b5d11afbbf32b579bec21f))
* **ui:** route feeder lines through open aisles and clear bubble overlaps ([558a264](https://github.com/luisenriquecgongora/jefecito/commit/558a264132dafbe94b60dbfb19432c54fc069901))
* **ui:** show images embedded in plans ([0dbd5cf](https://github.com/luisenriquecgongora/jefecito/commit/0dbd5cf0edf031fb7ce19bbf78b9e93f6d3c71a5))
* **ui:** show images embedded in plans ([319c164](https://github.com/luisenriquecgongora/jefecito/commit/319c1648cfab4add472d6f6c930950d072e6557b))
* **ui:** show step titles in the Steps list ([deb2b0b](https://github.com/luisenriquecgongora/jefecito/commit/deb2b0b3aee67fc387fe78fc74df665d4f56c243))
* **ui:** show step titles in the Steps list ([58f6393](https://github.com/luisenriquecgongora/jefecito/commit/58f639390ccefd125991a17e6f130c59cd3eef50))
* **ui:** suggest Continue only after real work ([15723b8](https://github.com/luisenriquecgongora/jefecito/commit/15723b84879eb77f9f0fb79facae131f92f7e705))
* **ui:** use auto-wrapping textarea for ticket titles and cross-board crate open ([bc255dd](https://github.com/luisenriquecgongora/jefecito/commit/bc255dd79ec63731350e6fb1472799b6486f3485))


### Performance Improvements

* load the office's Factory without rescanning git ([59f5727](https://github.com/luisenriquecgongora/jefecito/commit/59f5727b7d059e1d493b5c4c614d7a5eb49dc8e9))
* **tauri:** reuse the Factory matrix until refs move ([c987003](https://github.com/luisenriquecgongora/jefecito/commit/c987003153df93013ee67cb01cb33e309e14fefc))
* **ui:** show each board's Factory as soon as it loads ([9713322](https://github.com/luisenriquecgongora/jefecito/commit/9713322c2ac8dcad3e4db27fd43c839b3444df28))
* **ui:** smooth office 3d and default to current floor ([01a30e4](https://github.com/luisenriquecgongora/jefecito/commit/01a30e4205b481654291acb3cfea25e2eb002837))

## [0.15.2](https://github.com/luisenriquecgongora/jefecito/compare/v0.15.1...v0.15.2) (2026-12-11)


### Bug Fixes

* **tauri:** stop inventing ids for seen Claude sessions ([f4686f7](https://github.com/luisenriquecgongora/jefecito/commit/f4686f730c026446a7ba846a6ed0d0ea75e5bc58))
* **tauri:** stop inventing ids for seen Claude sessions ([dd4a067](https://github.com/luisenriquecgongora/jefecito/commit/dd4a067c11ac78db0ea9f267646a355c14119ea4))

## [0.15.1](https://github.com/luisenriquecgongora/jefecito/compare/v0.15.0...v0.15.1) (2026-12-11)


### Bug Fixes

* resume Claude sessions that were never used ([d66c274](https://github.com/luisenriquecgongora/jefecito/commit/d66c27492e424f50b2c39d0ce0899db31ac74cb1))
* **tauri:** mark Claude sessions never saved ([56b5838](https://github.com/luisenriquecgongora/jefecito/commit/56b5838c74a5238cb443d19a4b81529779ef738d))
* **ui:** start unused Claude sessions fresh ([85ed5a7](https://github.com/luisenriquecgongora/jefecito/commit/85ed5a74e7f8ddc00dfcae32b30199b4b0086282))

## [0.15.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.14.0...v0.15.0) (2026-12-11)


### Features

* **tauri:** store a drawing board per ticket ([f12ab04](https://github.com/luisenriquecgongora/jefecito/commit/f12ab0433dae6ffcd3155454d8dbbfd4d036545c))
* **ui:** add the Drawing board feature key ([666ecdb](https://github.com/luisenriquecgongora/jefecito/commit/666ecdb613a316f6b14b019a824c4fa9f409b8b6))
* **ui:** draw on a ticket's Board tab ([13969a0](https://github.com/luisenriquecgongora/jefecito/commit/13969a04041b9cab0d07eaecea6423982e6d2693))
* **ui:** drawing board tab on each ticket ([a66df3d](https://github.com/luisenriquecgongora/jefecito/commit/a66df3dc9e3975ce806a061c75dbf31a42ca30c6))

## [0.14.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.13.0...v0.14.0) (2026-12-11)


### Features

* **tauri:** ticket PRs, column age, board feed ([09319f0](https://github.com/luisenriquecgongora/jefecito/commit/09319f0fe15fa25ac57db8c549f40fd33d997b60))
* **ui:** card signal helpers and Updates feed ([35c776e](https://github.com/luisenriquecgongora/jefecito/commit/35c776e0060fc062f00dfe1828beb6b1fbaaa81b))
* **ui:** PR chip, stuck badge, Updates on board ([0f2acb8](https://github.com/luisenriquecgongora/jefecito/commit/0f2acb8e738d20b05c3121bb3c2c9972418cc530))
* **ui:** PR/CI chip, stuck tickets and Updates feed ([4bac7c3](https://github.com/luisenriquecgongora/jefecito/commit/4bac7c3fcf309a80efdc595b2dff6206d5d4b4f2))

## [0.13.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.12.0...v0.13.0) (2026-12-10)


### Features

* **tauri:** [JEF-32D72893] merge tickets into one ([fc14fa0](https://github.com/luisenriquecgongora/jefecito/commit/fc14fa0c0d2306ff9a6834b2ddd2158f8b7e4807))
* **ui:** [JEF-32D72893] multi-select cards and card menu ([72cdd32](https://github.com/luisenriquecgongora/jefecito/commit/72cdd32cb0b32079f2e4d7ee41dd2ea6e72ecc9d))
* **ui:** multi-select cards, right-click menu and merge ([00daac5](https://github.com/luisenriquecgongora/jefecito/commit/00daac51e7980f9877823021123fb086c15239dd))

## [0.12.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.11.0...v0.12.0) (2026-12-10)


### Features

* **ui:** [JEF-B3C62CC4] add large screenshot preview ([90d5051](https://github.com/luisenriquecgongora/jefecito/commit/90d505194f5801741cd2e27f8f3081b31fbf2580))
* **ui:** [JEF-B3C62CC4] open preview from card thumbnails ([d5bca05](https://github.com/luisenriquecgongora/jefecito/commit/d5bca055df337731f7393667dd495ea2154c8a26))
* **ui:** [JEF-E902DDF4] scope AI usage to the open board ([eb046c2](https://github.com/luisenriquecgongora/jefecito/commit/eb046c227ac3c5becdcb953cde6ef8b89dda07f1))
* **ui:** large screenshot preview; AI usage per board ([891d39c](https://github.com/luisenriquecgongora/jefecito/commit/891d39c55adac5ccf81011ea9bfea52b9fc3eee4))

## [0.11.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.10.0...v0.11.0) (2026-12-10)


### Features

* **tauri:** [JEF-0CC97FE4] card screenshot ids and thumbnails ([590f4cc](https://github.com/luisenriquecgongora/jefecito/commit/590f4ccab5c6bac50916fb5e8174b3f9086acbde))
* **ui:** [JEF-0CC97FE4] add card thumbnail component ([9835466](https://github.com/luisenriquecgongora/jefecito/commit/9835466aba20dab7e6bc99e07041bc9c87d108c3))
* **ui:** [JEF-0CC97FE4] show thumbnails and compare slider ([ccea273](https://github.com/luisenriquecgongora/jefecito/commit/ccea2736650e1b275fc5500ccdf17ba6057a6993))
* **ui:** screenshot thumbnails on cards with before-after fade ([4791e14](https://github.com/luisenriquecgongora/jefecito/commit/4791e1477b269c1abcbbaddde9cd6e34f1909032))

## [0.10.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.9.0...v0.10.0) (2026-12-10)


### Features

* **tauri:** [JEF-C2FCF03D] add OpenCode and Grok harnesses ([351d1e5](https://github.com/luisenriquecgongora/jefecito/commit/351d1e5dc154ce7abc9bcf1df6b550f9219c2893))


### Bug Fixes

* **ui:** [JEF-C2FCF03D] count handed-off tickets once ([372c810](https://github.com/luisenriquecgongora/jefecito/commit/372c810e591246128bbd2ae80573e5e5d59f541f))
* **ui:** count handed-off tickets once; add OpenCode and Grok ([24f5d85](https://github.com/luisenriquecgongora/jefecito/commit/24f5d8550dff521c2d740a5c8f7d925f1b0c264e))

## [0.9.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.8.0...v0.9.0) (2026-12-10)


### Features

* **ui:** [JEF-403525A9] resize ticket panel in narrow windows ([a89707b](https://github.com/luisenriquecgongora/jefecito/commit/a89707b20fc912bd868c7b82d25087ad3ed444da))
* **ui:** resize ticket panel in narrow windows ([3cdb0c8](https://github.com/luisenriquecgongora/jefecito/commit/3cdb0c8c5f9aef892b0c1028620a9ca721e878fb))

## [0.8.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.7.0...v0.8.0) (2026-12-10)


### Features

* **ui:** [JEF-5B2F4750] drag to resize the left bar ([6bff034](https://github.com/luisenriquecgongora/jefecito/commit/6bff034a2aed99eec7747176a20d163bf7d8e6b4))
* **ui:** [JEF-B45F576D] stop terminals on close or archive ([f3be262](https://github.com/luisenriquecgongora/jefecito/commit/f3be2626ee3b11d0a7ed3a624d1ba4063083afc2))

## [0.7.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.6.0...v0.7.0) (2026-12-10)


### Features

* **ui:** [JEF-581A9362] top level only board filter ([6099cf1](https://github.com/luisenriquecgongora/jefecito/commit/6099cf19620c4d9eb7bbcff46a7053a90d3cf3dd))

## [0.6.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.5.0...v0.6.0) (2026-12-10)


### Features

* **ui:** [JEF-9D585766] live state filter and running list ([259cec1](https://github.com/luisenriquecgongora/jefecito/commit/259cec13bde11a0758a374c7a0e79525699c9492))
* **ui:** [JEF-F0E7A72E] clickable live chips and usage list ([03b6d29](https://github.com/luisenriquecgongora/jefecito/commit/03b6d2936866398656a5a7308b1e793d31cf787b))
* **ui:** clickable live chips and running-ticket list ([7c36390](https://github.com/luisenriquecgongora/jefecito/commit/7c363906c6fb0a08b151f8f6d184d7ae2a8748c2))

## [0.5.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.4.0...v0.5.0) (2026-12-10)


### Features

* **ui:** [JEF-4618C3FE] put header buttons above the title ([fbc0941](https://github.com/luisenriquecgongora/jefecito/commit/fbc094133e2584ff1fa913d1246bcc40731d299d))
* **ui:** [JEF-4618C3FE] put header buttons above the title ([8aba531](https://github.com/luisenriquecgongora/jefecito/commit/8aba53171a65caceda43b501155538a7f839a042))

## [0.4.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.3.0...v0.4.0) (2026-12-10)


### Features

* **db:** [JEF-6591A427] archive finished tickets by hand ([4f3f24c](https://github.com/luisenriquecgongora/jefecito/commit/4f3f24cb1b0e951034a32031041fcc6ccf2a4499))
* **db:** [JEF-EB572027] expose latest agent activity ids ([8fd369c](https://github.com/luisenriquecgongora/jefecito/commit/8fd369ca67b34835d4317fce12b4753006216a04))
* **ui:** [JEF-6591A427] archive one ticket from its header ([427451c](https://github.com/luisenriquecgongora/jefecito/commit/427451c0647c474acb7f99adc8c7ccee9cb66f57))
* **ui:** [JEF-6591A427] collapse Done and add Archive ([079f564](https://github.com/luisenriquecgongora/jefecito/commit/079f56419808ceb9390138153becf93bca494e1c))
* **ui:** [JEF-6591A427] collapse Done columns and archive by hand ([b366552](https://github.com/luisenriquecgongora/jefecito/commit/b3665522081f94966a0bc322c3e8dbdd0b55570c))
* **ui:** [JEF-EB572027] news chips on cards ([115a087](https://github.com/luisenriquecgongora/jefecito/commit/115a087a44c42060cf3d45d03066c8b2ea1675c5))
* **ui:** [JEF-EB572027] show news chips on cards ([df8a323](https://github.com/luisenriquecgongora/jefecito/commit/df8a323f5267bd1a11b90f076738b9a6e100d57e))
* **ui:** fold a stopped terminal to one bar ([e8c0d48](https://github.com/luisenriquecgongora/jefecito/commit/e8c0d48072dd64ac46353ce7687f8b1bada2df72))
* **ui:** fold a stopped terminal to one bar ([9249c76](https://github.com/luisenriquecgongora/jefecito/commit/9249c76af9ad93a018b98ed5d15ab3c52da69a21))

## [0.3.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.2.0...v0.3.0) (2026-12-10)


### Features

* **ui:** add a close ticket button to the header ([aa613e7](https://github.com/luisenriquecgongora/jefecito/commit/aa613e7409e5680e048498e51eb7067f1a6fd9d6))
* **ui:** add a close ticket button to the header ([df51efd](https://github.com/luisenriquecgongora/jefecito/commit/df51efdd5405306268e89c93d6ca49bafc488724))

## [0.2.0](https://github.com/luisenriquecgongora/jefecito/compare/v0.1.0...v0.2.0) (2026-12-10)


### Features

* **cli:** [JEF-4C276713] remind about empty plans on review/done ([07f21b1](https://github.com/luisenriquecgongora/jefecito/commit/07f21b14af09ff35462d8b9cb7b9f4145d38c73e))
* **cli:** guard done against skipping review pipeline columns ([4ccc87c](https://github.com/luisenriquecgongora/jefecito/commit/4ccc87c849f46b922f167903073c03c5b0121ad3))
* details for each terminal in the continue dialog ([280a115](https://github.com/luisenriquecgongora/jefecito/commit/280a115bf28d9e84fd7544fa3c553f146fd5e523))
* **hooks:** [JEF-4C276713] store approved plans on the ticket ([ee255ea](https://github.com/luisenriquecgongora/jefecito/commit/ee255ea066c82976fe9e64f86402e0e6dd2eadda))
* **tauri:** [JEF-5FB04E34] read agent context and usage limits ([01e25fd](https://github.com/luisenriquecgongora/jefecito/commit/01e25fdd1b7162bab64c3e7a67924f689ac80227))
* **tauri:** [JEF-8D13BE62] record how an image was attached ([fc2ede8](https://github.com/luisenriquecgongora/jefecito/commit/fc2ede8b4106213b1b6e9dbfa5f509d60e176138))
* **ui:** [JEF-5FB04E34] add Light and Advanced app modes ([e087ba1](https://github.com/luisenriquecgongora/jefecito/commit/e087ba17a57430ee582725c790829af9508d14e3))
* **ui:** [JEF-5FB04E34] add the AI usage panel to the rail ([1b8df92](https://github.com/luisenriquecgongora/jefecito/commit/1b8df9241b7c1a16845dbe8372e7b16490c53576))
* **ui:** [JEF-5FB04E34] ask for the app mode on first run ([0eb03b7](https://github.com/luisenriquecgongora/jefecito/commit/0eb03b7749001d567d073dc947c273ea3c942076))
* **ui:** [JEF-5FB04E34] keep images in Light mode ([a4df3d1](https://github.com/luisenriquecgongora/jefecito/commit/a4df3d1999409842a472bdde6ee7cc9154488a57))
* **ui:** [JEF-5FB04E34] Light and Advanced app modes ([244319d](https://github.com/luisenriquecgongora/jefecito/commit/244319db16ae796696e0c87218c1873c4e323a36))
* **ui:** [JEF-5FB04E34] polish Light mode for non-developers ([958db3f](https://github.com/luisenriquecgongora/jefecito/commit/958db3f769c9e4542e3cc4b9297e1caf31aedea7))
* **ui:** [JEF-5FB04E34] suggest an app mode per board preset ([c0760d6](https://github.com/luisenriquecgongora/jefecito/commit/c0760d61312c9cfca584e1a071148ae76ae258f0))
* **ui:** [JEF-8D13BE62] attach images in the New task dialog ([00f1a15](https://github.com/luisenriquecgongora/jefecito/commit/00f1a159cafcee577a27269b519798dbbeed142c))
* **ui:** [JEF-8D13BE62] attach images to new tickets, show attach info ([94f3d34](https://github.com/luisenriquecgongora/jefecito/commit/94f3d343f8eaaecb84bfcc6e5731a3bfe872b414))
* **ui:** [JEF-8D13BE62] show how and when each image was attached ([08cfa19](https://github.com/luisenriquecgongora/jefecito/commit/08cfa1960f1949f78ff21c78a952bf2ef06fac10))
* **ui:** add a content calendar board preset ([adfb691](https://github.com/luisenriquecgongora/jefecito/commit/adfb691ae107137bf41d266a2ad544862654c274))
* **ui:** cap board card height with clamps ([6dcafe6](https://github.com/luisenriquecgongora/jefecito/commit/6dcafe6135d489f5358e89878c3f1b3879f7bfdf))
* **ui:** cap card height and add a content calendar preset ([70fa24b](https://github.com/luisenriquecgongora/jefecito/commit/70fa24b035eca7fcfc9e9335d4e033bd072fc73f))
* **ui:** expand terminals in the continue dialog ([3e177bd](https://github.com/luisenriquecgongora/jefecito/commit/3e177bd8d074c054241f9fef4502f35d5fcd5b40))
* **workflow:** [JEF-4C276713] require saving plans to the ticket ([e8d5cd4](https://github.com/luisenriquecgongora/jefecito/commit/e8d5cd4e40cfff1700bcad48823da37c22815b81))
* **workflow:** [JEF-4C276713] save agent plans to the ticket ([fed78e6](https://github.com/luisenriquecgongora/jefecito/commit/fed78e6572f5cc43c1539093ce9cbb74efbd2fed))


### Bug Fixes

* **cli:** [JEF-4C276713] remind on custom review statuses ([38ac0e9](https://github.com/luisenriquecgongora/jefecito/commit/38ac0e90bc9569f8ac3bc1ed8d016b6460c62181))
* **ui:** [JEF-8D13BE62] reword the new-ticket attach line ([a345379](https://github.com/luisenriquecgongora/jefecito/commit/a3453797823404d2495fc246d3f68c7e63d0ee31))
