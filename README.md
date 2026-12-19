# 大模型性能测试 Prompts

一组用于测试大模型代码生成能力的炫酷 prompt 集合。

![](./assets/images/cover.png)

## 包含的测试场景

### Season 4

| Prompt | 描述 | 主要考察大模型能力 |
|--------|------|-------------------|
| [gaussian-splat-world](./instruction/season4-gaussian-splat-world.md) | 深夜黑客工作室实时高斯泼溅（自研 splat 渲染，50–150 万 splat） | ![](https://img.shields.io/badge/GPU-Gaussian_splatting-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Math-Cov3D_projection-2EA043?style=flat-square) ![](https://img.shields.io/badge/Sort-Worker_radix-6B7280?style=flat-square) ![](https://img.shields.io/badge/Scene-Procedural_splats-5865F2?style=flat-square) ![](https://img.shields.io/badge/PostFX-Film_grain-9333EA?style=flat-square) |
| [ray-tracing-v2](./instruction/season4-ray-tracing-v2.md) | 夹胶玻璃幕墙碎裂定格 + 蒙特卡洛路径追踪（WebGL2 + Cannon） | ![](https://img.shields.io/badge/GPU-Path_trace_frag-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Optics-Beer--Lambert_TIR-2EA043?style=flat-square) ![](https://img.shields.io/badge/Physics-PVB_laminate-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Light-NEE_MIS-9333EA?style=flat-square) ![](https://img.shields.io/badge/Scene-Puddle_caustics-5865F2?style=flat-square) |

### Season 3

| Prompt | 描述 | 主要考察大模型能力 |
|--------|------|-------------------|
| [coffee-cream](./instruction/season3-coffee-cream.md) | 玻璃杯中咖啡与奶油混合（纯 WebGPU + WGSL 流体） | ![](https://img.shields.io/badge/GPU-WebGPU_WGSL-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Physics-Eulerian_fluid-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Solver-Multigrid_pressure-2EA043?style=flat-square) ![](https://img.shields.io/badge/Optics-Glass_refraction-5865F2?style=flat-square) ![](https://img.shields.io/badge/Volume-Single_scatter-9333EA?style=flat-square) |
| [drill-wars](./instruction/season3-prompt-drill-wars.md) | 8 款工业电钻对决与慢镜头回放（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Physics-Joint_constraints-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Modeling-Procedural_drills-5865F2?style=flat-square) ![](https://img.shields.io/badge/VFX-GPU_sparks-9333EA?style=flat-square) ![](https://img.shields.io/badge/UX-Slowmo_replay-6B7280?style=flat-square) |
| [industrial-dual-shaft-shredder](./instruction/season3-industrial-dual-shaft-shredder.md) | 工业双轴撕碎机粉碎公路车 / 笔记本 / 尖叫鸡（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Modeling-Procedural_CAD-5865F2?style=flat-square) ![](https://img.shields.io/badge/Physics-Dual_shaft_bite-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Destruct-Material_fracture-2EA043?style=flat-square) ![](https://img.shields.io/badge/FX-Battery_thermal-9333EA?style=flat-square) |
| [marble-race](./instruction/season3-marble-race.md) | 十强弹珠大奖赛直播与光线追踪玻璃渲染（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Shader-Analytic_glass_RT-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Optics-Thin_film_dispersion-2EA043?style=flat-square) ![](https://img.shields.io/badge/Physics-Pure_rolling-FF6B35?style=flat-square) ![](https://img.shields.io/badge/UX-Broadcast_cameras-6B7280?style=flat-square) |
| [red-hot-nickel-ball](./instruction/season3-red-hot-nickel-ball.md) | 1000°C 烧红镍球熔穿冰封软糖（Three.js + Web Audio） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Optics-Nested_refraction-5865F2?style=flat-square) ![](https://img.shields.io/badge/Physics-Thermal_melt-FF6B35?style=flat-square) ![](https://img.shields.io/badge/FX-Boil_steam-9333EA?style=flat-square) ![](https://img.shields.io/badge/Audio-Web_Audio_ASMR-6B7280?style=flat-square) |
| [transparent-cd-cases](./instruction/season3-transparent-cd-cases.md) | 透明 CD 光盘盒折射与盘面衍射（自定义 ShaderMaterial） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Shader-Custom_dielectric-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Optics-Plastic_refraction-5865F2?style=flat-square) ![](https://img.shields.io/badge/Disc-Rainbow_diffraction-2EA043?style=flat-square) ![](https://img.shields.io/badge/Pipeline-Linear_HDR-9333EA?style=flat-square) |

### Season 2

| Prompt | 描述 | 主要考察大模型能力 |
|--------|------|-------------------|
| [elephant-v2](./instruction/season2-elephant-v2.md) | 「大象牙膏」v2：锥形瓶、瓶内径向边界与喷嘴加速（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Modeling-Conical_flask-5865F2?style=flat-square) ![](https://img.shields.io/badge/Physics-Bottle_R_of_y-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Dynamics-Nozzle_Venturi-FF6B35?style=flat-square) ![](https://img.shields.io/badge/FX-2k_foam_field-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Scene-Gradient_skybox-6B7280?style=flat-square) |
| [floppydisk](./instruction/season2-floppydisk.md) | 3.5 英寸软盘爆炸图 / 工程蓝图（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Camera-Ortho_isometric-61DAFB?style=flat-square) ![](https://img.shields.io/badge/CAD-Exploded_view-6B7280?style=flat-square) ![](https://img.shields.io/badge/QA-Spatial_alignment-2EA043?style=flat-square) ![](https://img.shields.io/badge/UX-Orbit_controls_map-5865F2?style=flat-square) |
| [heavens-door](./instruction/season2-heavens-door.md) | 「天堂之门」体积雾漩涡与丁达尔光（Three.js 单文件） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Shader-Raymarch_fog-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Light-God_rays-9333EA?style=flat-square) ![](https://img.shields.io/badge/Noise-Curl_vortex-2EA043?style=flat-square) ![](https://img.shields.io/badge/Perf-Step_budget-6B7280?style=flat-square) |
| [ray-tracing](./instruction/season2-ray-tracing.md) | 砖墙坍塌 + 片元路径追踪定格（WebGL2 + Cannon） | ![](https://img.shields.io/badge/GPU-Path_trace_frag-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Math-PBR_GGX_IS-2EA043?style=flat-square) ![](https://img.shields.io/badge/Data-GPU_instance_tex-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Physics-Cannon.js-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Accumulation-Ping_pong_RT-9333EA?style=flat-square) |
| [volcano](./instruction/season2-volcano.md) | 火山喷发全周期（Three.js ES module） | ![](https://img.shields.io/badge/3D-Three.js_r160-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Shader-onBeforeCompile_height-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Sync-CPU_GPU_heightfield-2EA043?style=flat-square) ![](https://img.shields.io/badge/VFX-GPGPU_particles-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Lighting-IBL_exposure_budget-5865F2?style=flat-square) |

### Season 1

| Prompt | 描述 | 主要考察大模型能力 |
|--------|------|-------------------|
| [blow-water](./instruction/season1-blow-water.md) | 水下鞭炮、空化气泡与水柱喷射（单文件 Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/VFX-Cavitation_flow-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Material-Glass_IOR-5865F2?style=flat-square) ![](https://img.shields.io/badge/PostFX-Bloom_ACES-9333EA?style=flat-square) ![](https://img.shields.io/badge/Motion-Staged_timeline-6B7280?style=flat-square) |
| [car-crash](./instruction/season1-car-crash.md) | 玩具小车跑步机淘汰赛（Three.js + Cannon-es） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Physics-Cannon--es-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Collision-SAP_broadphase-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Constraints-Hinge_vehicle-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Engineering-Anti_clipping-6B7280?style=flat-square) |
| [elephant](./instruction/season1-elephant.md) | 「大象牙膏」化学实验喷发（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Modeling-Flask_glass-5865F2?style=flat-square) ![](https://img.shields.io/badge/FX-Particle_foam-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Material-Transmission-5865F2?style=flat-square) ![](https://img.shields.io/badge/State-Liquid_level_drop-6B7280?style=flat-square) |
| [firecracker](./instruction/season1-firecracker.md) | 透明箱内鞭炮连锁爆炸（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/VFX-Particles_debris-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Logic-Chain_reaction-2EA043?style=flat-square) ![](https://img.shields.io/badge/Lighting-Dynamic_burst-9333EA?style=flat-square) ![](https://img.shields.io/badge/PostFX-Screen_flash-9333EA?style=flat-square) |
| [fluid](./instruction/season1-fluid.md) | 杯子倾倒 2D 粒子「流体」（Python + pygame） | ![](https://img.shields.io/badge/Lang-Python_pygame-3776AB?style=flat-square) ![](https://img.shields.io/badge/Physics-Particle_pour-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Collision-Line_segments-2EA043?style=flat-square) ![](https://img.shields.io/badge/Integrator-Euler_step-6B7280?style=flat-square) ![](https://img.shields.io/badge/Code-OOP_structure-6B7280?style=flat-square) |
| [hydro-maze](./instruction/season1-hydro-maze.md) | 递归迷宫 + 粒子水流寻路（Python + pygame） | ![](https://img.shields.io/badge/Lang-Python_pygame-3776AB?style=flat-square) ![](https://img.shields.io/badge/Algo-Recursive_backtracker-2EA043?style=flat-square) ![](https://img.shields.io/badge/Physics-Fluid_particles-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Perf-Spatial_hashing-2EA043?style=flat-square) |
| [pintrest](./instruction/season1-pintrest.md) | Pinterest 风格页面（单文件 HTML/CSS/JS） | ![](https://img.shields.io/badge/UI-HTML_CSS_JS-5865F2?style=flat-square) ![](https://img.shields.io/badge/Layout-Masonry_grid-5865F2?style=flat-square) ![](https://img.shields.io/badge/Responsive-Breakpoints-5865F2?style=flat-square) ![](https://img.shields.io/badge/UX-Dropdown_menu-5865F2?style=flat-square) |
| [rbmk-blow](./instruction/season1-rbmk-blow.md) | RBMK 反应堆事故电影感分镜（Three.js + GSAP） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Motion-GSAP_timeline-9333EA?style=flat-square) ![](https://img.shields.io/badge/Scene-Procedural_reactor-61DAFB?style=flat-square) ![](https://img.shields.io/badge/VFX-Bloom_glare-9333EA?style=flat-square) ![](https://img.shields.io/badge/Domain-Plant_layout_story-6B7280?style=flat-square) |
| [roche-limit](./instruction/season1-roche-limit.md) | 月球突破洛希极限并瓦解坠落（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Texture-Canvas_procedural-2EA043?style=flat-square) ![](https://img.shields.io/badge/Shader-Atmosphere_Fresnel-1B1F23?style=flat-square) ![](https://img.shields.io/badge/Physics-Tidal_toy_model-FF6B35?style=flat-square) ![](https://img.shields.io/badge/Layout-Fibonacci_chunks-2EA043?style=flat-square) |
| [rollercoaster](./instruction/season1-rollercoaster.md) | 云霄飞车管道与小球循环（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Curve-CatmullRom3D-2EA043?style=flat-square) ![](https://img.shields.io/badge/Geometry-Tube_track-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Quality-G1_smoothing-6B7280?style=flat-square) ![](https://img.shields.io/badge/Camera-Follow_orbit-6B7280?style=flat-square) |
| [rubiks-cube](./instruction/season1-rubiks-cube.md) | 5 阶魔方（材质与栈式复原）（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Graphics-Multi_material-5865F2?style=flat-square) ![](https://img.shields.io/badge/Logic-Stack_undo_solve-2EA043?style=flat-square) ![](https://img.shields.io/badge/Animation-Tween_turns-9333EA?style=flat-square) |
| [tourbillon](./instruction/season1-tourbillon.md) | 陀飞轮机芯原理演示（Three.js） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Rig-Hierarchy_motion-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Domain-Horology_motion-6B7280?style=flat-square) ![](https://img.shields.io/badge/Lighting-PMREM_bright_BG-5865F2?style=flat-square) ![](https://img.shields.io/badge/PostFX-Bloom_tuned-9333EA?style=flat-square) |
| [year-of-horse](./instruction/season1-year-of-horse.md) | 串鞭炮燃放与马年吉祥物（Three.js + SVGLoader） | ![](https://img.shields.io/badge/3D-Three.js-61DAFB?style=flat-square) ![](https://img.shields.io/badge/Pipeline-SVG_extrude-5865F2?style=flat-square) ![](https://img.shields.io/badge/Timing-Multi_rate_constraints-2EA043?style=flat-square) ![](https://img.shields.io/badge/VFX-Emissive_Bloom_only-9333EA?style=flat-square) ![](https://img.shields.io/badge/Motion-Rigid_style_props-FF6B35?style=flat-square) |


## 用途

这些 prompt 主要用于评估大模型在复杂视觉效果、物理模拟、动画生成等方面的代码能力。

## English Prompts

Season 1 与 Season 2 的 prompt 均有英文版，位于 [`instruction-en/`](./instruction-en/)，与中文版逐条对应（结构、技术约束、参数完全保留）。
Season 1 and Season 2 prompts have faithful English translations under [`instruction-en/`](./instruction-en/), mirroring the Chinese original (same structure, technical constraints, and parameters).


## License

CC-BY-NC-SA 4.0
