咖啡奶油流体 WebGPU 光影测试 Prompt
------------------------------------

(CC-BY-NC-SA 4.0 by karminski-牙医)


**角色：** 你是一位精通 WebGPU、WGSL 计算着色器、实时体积渲染和欧拉网格流体模拟的图形程序员。

**目标：** 创建一个单文件 `index.html`，用纯手写 WebGPU + WGSL 实现一个可交互的 3D 场景：深色摄影棚里立着一只细长的玻璃直筒杯，用户把咖啡和奶油倒进杯子，奶油在咖啡中翻卷、扩散、上浮，形成被主光照亮的云团。画面的关键是**玻璃与液体的光影**（解析折射、Fresnel、全反射、液体单次散射）和**3D 流体模拟**（MacCormack 平流、涡量约束、浮力、倒入射流、多重网格压力求解、组分守恒）。

---

## 0. 硬性约束

*   **只用 WebGPU + WGSL**。浏览器不支持 WebGPU 时，显示一张居中的说明卡片，不要回退到 WebGL。
*   **单个 `index.html` 交付**：所有 HTML、CSS、JS、WGSL 都写在这一个文件里（WGSL 用 JS 模板字符串）。
*   **零依赖、零资源**：不用 Three.js 或任何库，不加载贴图、模型、HDR 环境图、字体以外的任何外部资源。环境光照全部由着色器解析计算。
*   **代码和注释全部使用英文。**
*   全部 compute / render 管线在加载阶段用 `createComputePipelineAsync` / `createRenderPipelineAsync` 并行编译，加载界面显示进度条（"Starting WebGPU… N%"）。渲染循环内不允许再编译任何管线。
*   控制台日志统一加前缀 `[brewski]`，只在启动、管线就绪、网格创建、首帧、自动降档和出错时输出。

---

## 1. 世界尺度与几何

世界单位任意，杯子立在原点，y 轴朝上。

*   **玻璃杯（唯一容器）**：细长直筒果汁杯，薄壁薄底。
    *   内半径 `GLASS_RI = 0.52`，外半径 `GLASS_RO = 0.553`
    *   杯底厚度 `GLASS_FLOOR = 0.033`（外底在 y=0，内底在 y=0.033）
    *   杯口高度 `RIM_Y = 2.96`
    *   玻璃折射率 1.52，液体折射率 1.333
*   **模拟域**：紧贴杯子，x,z ∈ [-0.6, 0.6]，y ∈ [0, 3]。网格单元必须是立方体，所以 y 方向格数是 x/z 的 2.5 倍。
*   **液腔 SDF**（模拟和渲染共用，必须一致）：

```wgsl
fn sdCavity(p: vec3f) -> f32 {
  let dWall = length(p.xz) - GLASS_RI;
  let dFloor = GLASS_FLOOR - p.y;
  let w = vec2f(max(dWall, 0.0), max(dFloor, 0.0));
  return min(max(dWall, dFloor), 0.0) + length(w);
}
```

*   **相机**：FOV 29°，初始位置 `(-2.05, 3.08, 8.05)`，注视点 `(-0.14, 1.26, 0.16)`。
    *   轨道相机，右键拖动（或 Alt+左键拖动）旋转，滚轮缩放（半径 2 到 24）。
    *   yaw 和 pitch 都不设限，可以翻过杯顶、转到杯底下面；越过极点时 up 向量取轨道切线方向，水平拖动方向相应翻转。
    *   yaw、pitch、半径都用 `1 - exp(-dt*10)` 指数平滑追目标值。

---

## 2. 摄影棚环境与光照（重点）

环境函数同时用于可见背景和所有反射 / 折射查询，保证玻璃里看到的东西和它背后的东西一致。所有颜色都是线性空间 HDR。

*   **灯光参数**：
    *   主光方向 `keyDir = normalize(0.62, 0.66, 0.42)`，颜色 `(1.38, 1.22, 0.98)`
    *   补光方向 `fillDir = normalize(-0.6, 0.42, 0.68)`，颜色 `(0.42, 0.36, 0.29)`
    *   环境光颜色 `(0.5, 0.41, 0.32)`
    *   背景基色 `0x14110E`（sRGB 转线性后使用）
    *   曝光 0.98
*   **影棚渐变**（无缝背景）：`envGradient(rd) = mix(base*2.2, base*0.7, smoothstep(0, 0.85, rd.y))`，其中 `base` 是背景基色。
*   **Softbox 灯箱**：每个灯箱是一个朝向 `center` 的矩形面光源。把 `rd` 投影到垂直于 `center` 的平面（`pl = rd / dot(rd, c)`），在平面内的两个轴向上分别做软边遮罩：`(1 - smoothstep(half.x*0.45, half.x, |x|)) * (1 - smoothstep(half.y*0.7, half.y, |y|))`。共 5 块：

| 位置         | center 方向       | 半尺寸       | 辐亮度            |
| ------------ | ----------------- | ------------ | ----------------- |
| 主光         | keyDir            | (0.55, 0.38) | keyColor × 7      |
| 补光         | fillDir           | (0.62, 0.42) | fillColor × 6     |
| 顶部长条     | (0, 1, 0.12)      | (0.95, 0.14) | (2.4, 2.05, 1.6)  |
| 左后落地灯条 | (-1, 0.05, -0.42) | (0.16, 1.2)  | (2.6, 2.3, 1.95)  |
| 右后落地灯条 | (1, 0.05, -0.3)   | (0.14, 1.2)  | (2.0, 1.75, 1.45) |

*   **关键规则**：softbox **只出现在反射里**，直接看背景时看不到。两根竖直落地灯条负责在杯子两侧轮廓上拉出细长的竖向高光。
    *   `envRadiance(rd) = envGradient(rd) + softboxes(rd)`：用于界面反射
    *   `backdrop(ro, rd)`：直接可见的背景，只有渐变和地面，没有 softbox
    *   `reflection(ro, rd)`：反射光线朝下且地面可见时，返回 `backdrop + softboxes`；否则返回 `envRadiance`
*   **地面**（y=0，单面）：
    *   相机在地面以下（`camPos.y <= 0`）时地面整个隐藏，杯子悬浮在渐变背景里。
    *   视线朝下时与地面求交；在地平线附近用 `smoothstep(0, 0.25, -rd.y)` 从渐变过渡到地面颜色。
    *   地面着色：

```
albedo  = base * 5.5
contact = 1 - 0.6 * exp(-max(r - GLASS_RO, 0) * 9)     // 杯脚接触暗化
falloff = 1 / (1 + 0.012 * r²)
key     = keyColor * max(keyDir.y, 0) * floorShade(p.xz)
amb     = ambient * 0.35 * contact
floor   = albedo * (key + amb) * falloff
```

*   **floorShade**：杯柱沿主光方向投下的阴影，以及透过饮料的染色光池。
    *   取 `dir = keyDir.xz`。把地面点到"从原点沿 -dir 延伸、长度 `sMax = RIM_Y / max(keyDir.y, 0.05)` 的线段"的最近距离记为 `dmin`。
    *   `glassShadow = smoothstep(GLASS_RO - 0.08, GLASS_RO + 0.1, dmin)`
    *   `wet = clamp(fillFraction * 1.6, 0, 1)`
    *   `through = mix(vec3(0.92, 0.91, 0.89), drinkTint, wet)`：空玻璃几乎不挡光，主要是饮料在挡光和染色
    *   `pool = smoothstep(GLASS_RO, GLASS_RI*0.4, dmin) * (0.35 + 0.65*fillFraction)`
    *   `floorShade = mix(through * mix(0.88, 0.55 + 0.6*pool, wet), vec3(1), glassShadow)`
*   **drinkTint**：由 CPU 按饮料平均组分计算，表示穿过饮料的光的颜色。

```
coffee = exp(-COFFEE_ABSORB * c * 0.16)   // c = 平均咖啡浓度，逐通道
milk   = clamp(cream * 1.4, 0, 1)
tint   = coffee * (1 - milk) + vec3(0.92, 0.86, 0.78) * milk
```

---

## 3. 玻璃 + 液体单 pass 渲染（重点）

一个全屏片元着色器完成玻璃、液面、液体体积的全部渲染。核心是**一个扁平的介质状态机循环**：介质只有 `AIR / GLASS / LIQUID` 三种，循环上限 `64 + maxLiquidSteps` 次。累积辐亮度 `L` 和逐通道透射率 `T`；`max(T) < 0.003` 时提前退出。

*   **包围体**：半径 0.6、y ∈ [0, 3.08] 的圆柱。主光线先和它求交，不相交就输出透明（alpha=0，深度=0）；光线离开包围体时加上 `T * exitRadiance`。
*   **相机光线**：用 `invViewProj` 把 NDC 近平面点和远平面点反投影后求方向；像素坐标加上 TAA 抖动。

### 3.1 玻璃解析求交

`glassHit(ro, rd)` 返回最近交点距离 `t` 和**玻璃实体的外法线** `n`，依次测试：

1.  外圆柱面 R=`GLASS_RO`，y ∈ [0, RIM_Y]，法线朝外
2.  内圆柱面 R=`GLASS_RI`，y ∈ [GLASS_FLOOR, RIM_Y]，法线朝内（指向液腔）
3.  外底圆盘 y=0，r ≤ GLASS_RO，法线 -y
4.  内底圆盘 y=GLASS_FLOOR，r ≤ GLASS_RI，法线 +y
5.  杯口环 y=RIM_Y，GLASS_RI ≤ r ≤ GLASS_RO。**几何上是平环，但法线按半圆唇口计算**，让高光覆盖很多反射方向，而不是变成闪烁的亚像素亮点：

```
u = (r - RI) / (RO - RI) * 2 - 1;  a = u * 1.2
n = (radial.x * sin(a), cos(a), radial.y * sin(a))
if (dot(rd, n) * rd.y <= 0) n = (0, 1, 0)
```

### 3.2 各介质的规则

*   **Schlick Fresnel**：`F = f0 + (1-f0)(1-cosθ)^5`，`f0 = ((n1-n2)/(n1+n2))²`。

*   **AIR 介质**：
    *   液面用 sphere tracing 逼近：`liquidDist(p) = max(sdCavity(p), p.y - surfaceHeight(p.xz))`，步长 `min(max(d*0.92, 0.002), 4)`。
    *   同时用 `glassHit` 测玻璃：如果玻璃交点比这一步近，就走到玻璃上，累加 `T*F*reflection(p, reflect(rd,n))`，`T *= 1-F`，折射进玻璃（n 1.0 → 1.52）。
    *   如果 `liquidDist < 0.0012`：在液面上用液面法线做反射 `T*F*envRadiance(reflect)`，然后折射进液体（1.0 → 1.333）。
    *   记录**首次命中距离**，作为 TAA 重投影用的深度输出。

*   **GLASS 介质**：
    *   直接解析求下一个玻璃界面，`T *= exp(-glassAbs * t * 6)`，其中 `glassAbs = (0.094, 0.038, 0.056)`（略带绿色调的玻璃吸收）。
    *   **杯底落地规则**：出射面是外底（`n.y < -0.5`）且地面可见时，杯底贴着地面、中间没有空气隙，所以不做全反射，光线直接落在地面上，返回 `T * floorLit(p)`。
    *   其余出射面：用 `inLiquid(p + n*EPS*3)` 判断外侧是液体还是空气，决定第二介质折射率。
    *   **发生全反射**时反射光线，并把 `mirrored` 置为 true。全反射之后光线等于在看影棚的镜像，所以它离开场景时要用 `reflection()`（含 softbox），而不是 `backdrop()`。这是玻璃壁上出现明亮竖条反光的关键。
    *   **未发生全反射**时，`T *= 1-F`，进入对应介质。

*   **LIQUID 介质**：固定步长的单次散射 raymarch。
    *   步长 `stepLen = max(h*1.25, 1.8/maxSteps)`，h 是流体格子边长。
    *   第一步长度乘 `(0.25 + IGN 抖动)`，配合 TAA 消除分层条纹。
    *   **8³ brick 空域跳过**：读占用纹理，当前 brick 为空时直接跳到 brick 出口（`+0.002`）。
    *   每步检查玻璃交点和液面：
        *   碰到玻璃：截断这一步，然后走玻璃界面逻辑（1.333 → 1.52；全反射时反射并置 `mirrored`）。
        *   越过液面 `surfaceHeight`：在 `[0, s]` 上**二分 6 次**精确找到液面交点，然后从液体折射出去（1.333 → 1.0），全反射时反射。
    *   液体步数超过 `maxSteps` 时退出循环，剩余透射率仍然加上环境光，不要变黑。
    *   体积散射公式（在每一步中点采样密度和光照体积）：

```
coffee = den.r;  cream = den.g
sa = coffee * COFFEE_ABSORB                                    // 吸收 (8, 13.2, 22.5)
ss = cream * CREAM_SCATTER + coffee * vec3(0.3, 0.26, 0.22)    // 散射 (26, 24.5, 22)
st = sa + ss + 1e-4
li = lightVolume(uvw)                                          // rgb = 主光透射率, a = 天光遮蔽
albedo = ss / (ss + 2.35 * sa + 1e-4)                          // 2.35 = 多次散射吸收权重
phase  = HG(dot(rd, keyDir), g = 0.35) * 4π
keyIn  = keyColor * li.rgb * phase
ambIn  = (ambient + fillColor * 0.6) * li.a / 1.15             // 1.15 = 环境消光
ms     = 1 + 1.8 * albedo²                                     // 多次散射近似增益
inscatter = (keyIn + ambIn) * ms
stepT  = exp(-st * s)
L += T * ss * inscatter * (1 - stepT) / st                     // 解析步内积分
T *= stepT
```

*   **液面高度**：`surfaceHeight(xz) = fillY + ripple(xz) * fade`，其中 `fade = 1 - smoothstep(GLASS_RI - 0.14, GLASS_RI - 0.02, |xz|)`，让波纹在杯壁附近淡出，接触线保持平滑。法线用中心差分，间距 `e = 2*0.6/128`。
*   **输出**：两个渲染目标，一个是颜色 `rgba16float`（命中时 alpha=1），另一个是首次命中深度 `r32float`。体渲染分辨率按画质档位缩放（0.5 / 0.75 / 1.0）。

---

## 4. 光照体积（重点）

每个模拟步之后，用 compute pass 生成一张**半分辨率 3D 纹理** `rgba16float`：rgb 是朝主光方向的透射率，a 是天光遮蔽。

*   消光函数：`extinction(q) = coffee*COFFEE_ABSORB*0.32 + cream*CREAM_SCATTER*0.165`。阴影用的消光比主视线的小，避免奶油投下死黑的阴影。
*   格点满足 `sdCavity(p) > 0.08` 或 `p.y > fill + 0.03` 时，直接写 `vec4(1)`。
*   **防竖条纹规则**：腔壁外侧（但仍在 0.08 范围内）的格点，取**最近腔内点**的光照来计算：把半径钳到 `GLASS_RI - 0.006`，把 y 钳到 `[GLASS_FLOOR+0.006, fill-0.002]`。如果这些格点直接写"全亮"，三线性插值会让方形格子切圆柱的锯齿变成竖条纹。
*   **主光透射**：沿 keyDir 走 **固定 40 步、步长 0.04**，超出液面或离开液腔时停止，累加 `tau`，结果是 `exp(-tau)`。必须用固定的短步长：步长粗了会和密度网格产生混叠，出现沿格子方向的条纹。
*   **天光遮蔽**：5 个方向的锥形采样，每个方向 12 步、步长 0.05，消光取亮度 `dot(ext, (0.2126, 0.7152, 0.0722))`。
    *   方向：竖直向上 1 个（权重 0.15），加 4 个 35° 斜向（`normalize(cos(a)*0.7, 1, sin(a)*0.7)`，`a = k*π/2 + 0.4`，每个权重 0.2125）。
    *   `ao = Σ w * exp(-tauUp)`。只用一条竖直光线的话，每个云团下面都会挂一条生硬的暗纹。
*   **8³ brick 占用纹理**：每个 brick 存块内 `max(coffee + cream)`，低于 0.002 时记为 0，只统计活跃层。

---

## 5. 流体模拟（重点）

**欧拉网格**，全部数据都放在 3D 存储纹理上：

*   速度纹理 `vel`（rgba16float，xyz）
*   密度纹理 `den`（rgba16float，r = 咖啡浓度，g = 奶油体积分数；水是隐式的剩余分数，倒水的效果就是稀释）

速度和密度各用三张纹理轮换（V0/D0 = 当前状态，V1/D1 = 前向平流结果，V2/D2 = 校正后的平流结果），三张的角色固定不变。其余纹理：`curl`、`obstacles`、`divergence(r32f)`、`pressure(r32f)`、粗网格 `rhs(rg32f)` 和 `pressure(r32f)`、光照体积、brick 占用。所有 compute 着色器的 workgroup 都是 `4×4×4`。

**画质档位：**

| 档位 | 网格      | 体渲染分辨率 | 液体步数 | 前平滑 | 粗网格迭代 | 后平滑 |
| ---- | --------- | ------------ | -------- | ------ | ---------- | ------ |
| low  | 48×120×48 | 0.5×         | 40       | 2      | 16         | 2      |
| mid  | 72×180×72 | 0.75×        | 64       | 3      | 24         | 3      |
| high | 96×240×96 | 1.0×         | 96       | 4      | 30         | 4      |

格子边长 `h = 1.2 / nx`。

**调度：**

*   固定步长 30 Hz。连续 3 s 没有交互、也没有在倒入时，降到 15 Hz。每帧最多补 2 步，积压过多时清零。
*   模拟 dt 要乘慢动作系数（默认 0.65）。
*   **只派发活跃层**：`activeLayers = clamp(ceil(fillY/h) + 3, 4, ny)`。重置时（预设或清空）派发全部高度，否则液面上升时，平流会把旧饮料从上面的层拉回来。

### 5.1 每步 pass 顺序

```
obstacles → advectForward → advectCorrect → curl → force → divergence
→ [smoothFine red, black] × pre → restrict → [smoothCoarse red, black] × coarse → prolong
→ [smoothFine red, black] × post → project → light → occupancy
（再开一个单独的 compute pass：先 clearBuffer，然后跑 mass 归约）
```

### 5.2 各 pass 规则

*   **obstacles（格子分类）**：类型分 0 流体、1 固体、2 空气。
    *   `sdCavity(cellCenter) > -0.25h` 判为固体（玻璃），速度为 0
    *   `cellCenter.y > fillY` 判为空气
    *   其余判为流体
    *   越过 x/z 边界的邻居一律当固体；超出活跃层的当空气。

*   **advect（MacCormack）**：
    *   在格子坐标下计算 `dtc = dt / h`，速度用线性采样器做三线性采样。
    *   RK2 回溯：`v1 = vel(x)`，`v2 = vel(x - 0.5*dtc*v1)`，`xb = x - dtc*v2`。
    *   **前向 pass**：在 `xb` 采样速度和密度，写入 V1/D1。
    *   **校正 pass**：`xf = x + dtc*vel(x)`，`res = hat + 0.5*(orig(x) - hat(xf))`。然后把结果**钳到回溯点 `xb` 周围 8 个格点的 min/max 之间**，保证稳定。

*   **curl**：中心差分求涡量 `ω`，同时存 `|ω|`。

*   **force**（核心，每个流体格依次执行）：
    1.  **重置**：标志位为真时，直接写入预设组分，速度清零。
    2.  **固体格**：速度写固体速度，密度写 6 邻域中流体格的平均值；如果没有流体邻居，就写全部 6 邻的平均。这样外推每步向墙内多扩散一层，圆柱阶梯拐角处不会留下陈旧值。
    3.  **空气格**：有流体邻居时，速度和密度都取流体邻居的平均（自由表面外推）；没有流体邻居时，速度为 0，密度复制下面一格。
    4.  **流体格**：
        *   **无通量扩散**：`d += Σ(d_n - d) * 0.06`，只对流体邻居求和。MacCormack 会让格子级噪点一直存活，而且真实的咖啡和奶油本来也会互相模糊。
        *   **液面上升**：满足 `p.y > prevFill && prevFill < fill` 的格子是刚通过倒流进来的体积。
            *   正在倒入，或者杯子刚从空杯开始：取倒入组分 `pourComp`，速度为 0
            *   否则：复制旧的顶层格子，速度乘 0.5
            *   不要复制旧顶层来填充倒入中的新格子，否则会把浮在上面的奶油克隆一遍，破坏守恒。
        *   **奶油浮力（Boussinesq）**：`v.y -= 200 * (cream*0.0045 - meanHeaviness) * dt`，其中 `meanHeaviness = 全杯平均奶油分数 * 0.0045`。浮力只作用于偏离平均值的部分，所以均匀混合的饮料没有净体积力，压力求解不用去对抗它。
        *   **涡量约束**：
            *   `N = normalize(∇|ω|)`（中心差分）
            *   `gate = smoothstep(0.6, 1.2, |ω|)`：只增强真实的涡旋。低于阈值还施加的话，会把数值噪声放大成永不停歇的翻滚。
            *   `v += ε * h * gate * cross(N, ω) * dt`
            *   `ε = 3.2 * exp(-(停止倒入后经过的时间) / 1.5s)`：停止倒入后 1.5 s 时间常数衰减，静置的饮料不会自激翻滚。
        *   **倒入射流**（仅在液柱接触液面时生效）：

            ```
            rel = p.xz - impact.xz;  r2 = dot(rel, rel);  R = jetRadius;  depth = fill - p.y
            if (r2 < 6R² && depth < jetDepth):
              fall   = exp(-r2/R²) * (1 - smoothstep(0, jetDepth, depth))
              spread = normalize(rel.x, 0, rel.y) * jetSpeed * 0.18 * smoothstep(0.4*jetDepth, jetDepth, depth)
              jet    = (0, -jetSpeed, 0) + spread
              v = mix(v, jet, clamp(fall * 9 * dt, 0, 1))
              d = mix(d, pourComp, clamp(fall * 7 * dt, 0, 1))
            ```

        *   **按组分插值的粘度**：`rate = 0.2 + (0.85 - 0.2) * cream`，`v *= exp(-rate * dt)`。水和咖啡最稀，奶油最稠。
        *   **组分守恒修正**：见 5.3。
        *   **壁面和杯底摩擦**：
            *   `wallScale = 0.3 + 0.7 * rate / 0.85`
            *   除 -y 方向以外的任一邻居是固体时，`v *= exp(-10 * wallScale * dt)`
            *   -y 方向邻居是固体时，`v *= exp(-25 * wallScale * dt)`
        *   最后把密度钳到 `[0, 4]`。

*   **divergence**：中心差分，系数 `0.5/h`。
    *   固体邻居取固体速度（域外为 0）；空气邻居镜像本格速度（自由表面）。
    *   同时**热启动**压力：`p *= 0.9`。不保留全部压力，否则被封闭的液体口袋里压力会无限漂移。
    *   非流体格的压力写 0。

*   **压力求解（红黑 SOR + 两层粗网格修正）**：
    *   离散方程（每个流体格）：`Σ(非固体邻居的 p) - count * p_c = h² * div`，其中空气邻居 p=0，固体邻居不计入。
    *   **smoothFine**：红黑交替（用 `override PARITY` 常量编译两条管线），`pNew = (sum - h²·div) / count`，`p = mix(pOld, pNew, ω=1.6)`。
    *   **restrict**：粗网格是 2× 降采样。
        *   对每个粗格，把 8 个细格里流体格的残差 `h²·div - (sum - count·pc)` 累加，`rhs = 4 * r / nf`
        *   粗格类型：任一子格是流体则为流体，否则任一子格是空气则为空气，否则为固体
        *   粗网格误差清零
    *   **smoothCoarse**：同样的红黑 SOR 求误差 `e`，`eNew = (sum - rhs) / count`。
    *   **prolong**：把粗网格误差三线性插值后加回细网格压力。

*   **project**：
    *   梯度用中心差分 `0.5/h`；流体邻居取它的 p，固体邻居取本格 p（零法向梯度），空气邻居取 0。`v -= ∇p`。
    *   **不许流入固体**：逐轴检查，正方向邻居是固体时 `v[a] = min(v[a], solidVel[a])`，负方向邻居是固体时 `v[a] = max(...)`。
    *   **动量不增**：投影后本格速度不得超过本格和 6 邻居投影前的最大速度。共置网格上的投影是近似的，没有这条约束，窄缝里会持续泵入能量。
    *   速度逐分量钳在 ±6。
    *   固体格写固体速度，空气格原样透传。

### 5.3 组分守恒（mass 归约）

平流不守恒，长时间混合后咖啡和奶油的总量会漂移，所以要用 GPU 归约纠偏。

*   **mass pass**：对活跃层里的每个流体格，计算 `phi = clamp((den.r / coffeeStrength, den.g), 0, 2)`，乘 256 转成定点数。先在 workgroup 内用共享内存 `atomicAdd` 汇总，再加到全局 `array<atomic<u32>, 4>` 里（咖啡、奶油、保留位、流体格计数）。每步跑之前先 `clearBuffer`。
*   **下一步的 force pass** 读取这些总量：`actual = sums / (256 * count)`。将它与 CPU 记录的**实际倒入体积分数** `poured` 对比，对每个流体格做修正：

```
mixScale(actual, poured) = actual <= 1e-3 ? 1 : clamp(mix(1, poured/actual, 0.8), 0.85, 1.18)
raw   = (d.r / strength, d.g)
water = max(1 - raw.x - raw.y, 0) * mixScale(waterActual, waterPoured)
phi   = raw * (mixScale(coffee...), mixScale(cream...))
sum   = phi.x + phi.y + water;  if (sum > 0.05) phi /= sum
d.rg  = (phi.x * strength, phi.y)
```

*   以下情况跳过修正：杯中没有咖啡（strength=0）、流体格少于 64 个、当前是重置步。
*   效果：纯色区域保持不变，只校正混合区域里的比例。

---

## 6. 液面波纹

*   **数据**：一张 128² 的高度场，`rgba16float` 双缓冲，x = 高度，y = 竖直速度，覆盖 x,z ∈ [-0.6, 0.6]。有效半径 `SURFACE_R = GLASS_RI - 0.01`，圆外和空杯时写 0。
*   **子步划分**：每帧 `pairs = clamp(ceil(simDt / 0.006 / 2), 1, 3)` 对子步（成对执行，结果总是落回第 0 张纹理），子步长 `min(simDt, 0.036) / (pairs*2)`。
*   **体积守恒**：每个子步先跑一个**单 workgroup（256 线程）归约**，求圆内平均高度和平均速度，再在波动方程里扣除。这样液面不会整体抬升或下沉成一个平台。
*   **阻尼波动方程**：

```
s     = raw.xy - avg                // 去均值
lap   = 五点拉普拉斯 / dx²           // 圆外邻居取本格高度（反射边界）
c²    = 0.9²
damp  = 2.4 * (0.35 + 0.65 * viscRatio)   // viscRatio = 饮料平均粘度 / 0.85，稀的饮料荡得更久
force = c² * lap - damp * s.y - 6 * s.x
倒入时: force -= 9 * 6 * exp(-|rel|² / (1.6R)²) * (0.7 + 0.3*sin(t*41 + rel.x*23)*cos(t*29 + rel.y*19))
v = s.y + force*dt;   h = clamp(s.x + v*dt, -0.08, 0.08);   v = clamp(v, -3, 3)
```

---

## 7. 饮料状态（CPU）与倒流

**饮料状态：**

*   `hFill` 是液面高度占 3 的比例，`fillY = max(hFill, 0.033/3) * 3`。最大灌注比例 `MAX_FILL = 0.85`。`fillFraction` 归一化到 [0,1]，用于地面光池和 UI。
*   平均组分 `comp = (coffee, cream)`：每次灌入 `dv` 时按体积加权更新。
*   **咖啡浓度**：cold brew 0.35，espresso 0.62。倒奶油时组分为 `(0, 1)`。

**倒入控制：**

*   **落点**：鼠标光线与 `y = fillY` 平面求交，半径限制在 `0.6 * GLASS_RI` 以内。实际落点用 `1 - exp(-dt*14)` 指数平滑追目标。
*   **倒入高度**：`drop ∈ [0,1]`，默认 0.35，Shift+滚轮调节，UI 显示为 `4 + drop*18` cm。
*   **出水口高度**：`spout = RIM_Y + 0.2 + drop*1.2`，始终在杯口上方。

**液柱运动学：**

*   自由落体，`v0 = 0.9`，`g = 9`。
*   开始倒时，前端 `front = spout - (v0*t + 0.5*g*t²)`。
*   松手后，尾端以同样的公式下落；尾端落到液面以下时，液柱消失。
*   只有 `front <= 液面 && tail > 液面` 时才算真正注入（`flowing`）。注入期间 `hFill += 0.075 * pourSpeed * dt`，并驱动 GPU 射流。

**射流参数：**

```
jetSpeed  = 3.4 * (0.55 + 0.9*drop) * (0.7 + 0.3*pourSpeed)
jetDepth  = (0.14 + 0.55*drop) * (倒奶油时 ×1.25)
jetRadius = 0.105 * (0.8 + 0.4*pourSpeed)
inject    = 7
```

**倒流管体网格：**

*   每帧在 CPU 重建：48 环 × 32 边，顶点格式为 pos(3) + normal(3) + fall(1)，索引用 uint16。
*   范围：从 `min(tail, spout)` 到 `max(front, 液面 - 0.05)`。
*   **半径随下落变细**（连续性方程）：`v = sqrt(v0² + 2g*fall)`，`r = jetRadius*1.25 * sqrt(v0/v)`。
*   **自由端收圆**：只有正在下落的前端或尾端收圆，出水口端和插入液体的一端保持全半径。收圆长度 `cap = min(2r, len*0.5)`，系数 `neck = sqrt(clamp(dist/cap, 0, 1))`。
*   轻微摆动：`0.006 * min(fall,1) * (sin(t*5 + y*3), cos(t*4 + y*2.5))`。
*   **着色**（src-alpha 混合，不做深度测试）：
    *   丢弃杯内液面以下的片元。
    *   **丢弃背面**（`dot(n, view) < 0`）：管体按环序绘制，远侧半边绝不能混合到近侧半边上面。
    *   漫反射：`albedo * (key*max(n·L,0)*0.8 + fill*max(n·Lf,0)*0.6 + ambient*0.5)`
    *   高光：`envRadiance(reflect(-view, n)) * Fresnel(1.333)`
    *   本体不透明度和 Fresnel 反射是两层：`body = opacity*(0.75 + 0.25*ndv)`，`alpha = body + F*(1-body)`，`color = (diffuse*body + spec) / alpha`。
    *   液柱外观（albedo，opacity）：
        *   cold brew `(0.075, 0.035, 0.014), 0.9`
        *   espresso `(0.045, 0.02, 0.008), 0.9`
        *   奶油 `(0.86, 0.82, 0.74), 0.97`

---

## 8. 后处理

**帧图：**

```
volume(缩放分辨率, 抖动) → TAA(双缓冲 history) → composite(全分辨率: 背景 + 体渲染 + 倒流网格) → bloom → tonemap
```

*   **TAA**：
    *   **抖动**：Halton(2,3) 8 帧循环，以体渲染像素为单位，范围 [-0.5, 0.5]。
    *   **亮度压缩空间**：所有比较和混合在 `c / (1 + luma)` 空间里做，结束后用 `c / (1 - luma)` 还原。这样单个极亮的闪点（杯口、液面高光）不会主导邻域、导致帧间忽隐忽现。
    *   **方差裁剪**：用 3×3 邻域的均值 ± 1.25σ，再与 min/max 包围盒取交集。
    *   **重投影**：取 3×3 邻域内首次命中深度的最大值（没有命中时用到 `(0, 1.4, 0)` 的距离），重建世界坐标，用 `prevViewProj` 投影到上一帧。投影到屏幕外就不用历史。
    *   **混合系数**：静止时 0.12，相机移动时 0.3，重置或改分辨率后的第一帧为 1。
*   **合成**：`bg * (1 - vol.a) + vol.rgb`，其中背景在全分辨率下用 `backdrop()` 重新计算；然后叠加倒流网格。
*   **Bloom（双重滤波）**：共 6 级。
    *   **预滤波**：降到半分辨率，4 tap 采样，每个 tap 按 `1/(1+luma)` 加权（抗萤火虫）。阈值 1.25，soft knee = 阈值的一半。
    *   **down**：中心 ×4 加 4 个对角 tap，整体 /8。
    *   **up**：8 tap 帐篷滤波 /12，加法混合回上一级。
    *   **强度**：`0.24 * 0.35`。
*   **Tonemap**：`(hdr + bloom*strength) * 0.98` → ACES 拟合 `(x(2.51x+0.03))/(x(2.43x+0.59)+0.14)` → 手动转 sRGB → 加 `(IGN - 0.5)/255` 抖动，消除暗部色带。
*   **IGN**：`fract(52.9829189 * fract(0.06711056*x + 0.00583715*y))`，像素坐标加 `5.588238 * (frameIndex % 64)` 偏移。

---

## 9. 交互与 UI

**整体风格：** 深色半透明磨砂面板（`backdrop-filter: blur`），圆角、细边框，暖白色文字，屏幕四周加暗角。

**底部工具栏：** 单选组：咖啡 / 奶油，外加一个清空按钮。图标用内联 SVG。

**鼠标操作：**

*   左键拖动：倒入，落点跟随鼠标
*   右键拖动（或 Alt+拖动）：环绕相机
*   滚轮：缩放
*   Shift+滚轮：调整倒入高度

**快捷键：**

| 按键 | 功能            |
| ---- | --------------- |
| C    | 选咖啡          |
| R    | 选奶油          |
| E    | 清空            |
| M    | Macchiato 预设  |
| V    | Viral pour 预设 |
| H    | 隐藏界面        |

**右上角设置菜单：**

*   **Pour**
    *   咖啡类型：Cold brew / Espresso（默认 Espresso）
    *   倒速滑杆：0.25 到 2.0，默认 1.0
    *   慢动作滑杆：0.1 到 1.0，默认 0.65
*   **Actions**
    *   Macchiato：瞬间铺好 58% 奶油（重置流体），并切换到 espresso，等用户自己倒
    *   Viral pour：瞬间装好 58% cold brew，0.5 s 后自动从 `(0.08, 0.04)` 落点、`drop=0.85` 倒 2.4 s 奶油
    *   Empty glass
*   **Quality**：Auto / Low / Mid / High
*   **Display**
    *   统计面板：液位、倒入高度、FPS、档位、网格尺寸、体渲染分辨率、步数；支持 `timestamp-query` 时再显示每个 pass 的 GPU 毫秒数
    *   流体切片调试：在屏幕左下角画 z=0.5 的密度切片，咖啡显示为棕色，奶油显示为白色，液面位置画一条红线

**自动画质：**

*   从 high 档起步，前 2.5 s 是预热期，不做判断。
*   帧时间 > 18.5 ms（或 GPU > 16 ms）累计 1.5 s 时，降一档，并把原档位记为"已拒绝"。
*   GPU 持续 5 s 低于 9.5 ms 时，升一档，但不会回到已拒绝的档位。
*   换档时：网格尺寸变了就重建流体纹理，同时重建体渲染目标。

**初始状态：** 空杯。显示一行首次提示 "Pick a liquid, then drag over the glass · Right-drag to orbit"，第一次倒入后消失。

---

## 10. 验收要点

**期望画面：**

1.  深棕近黑的无缝摄影棚背景，看不到任何灯箱。地面有柔和的主光照明，杯子沿主光方向投下长长的影子。
2.  细长玻璃杯的两侧轮廓有清晰的竖直高光条（落地灯条的反射和全反射），杯口是一圈柔和、不闪烁的亮边，玻璃壁略带绿色调。
3.  倒入咖啡后，液体呈半透明的深琥珀色，透过液体能看到折射后的背景和地面。地面阴影中出现被饮料染成琥珀色的透光光池。
4.  往咖啡里倒奶油时，射流在液面下冲出蘑菇状的云团，云团翻卷、有清晰的涡旋结构，受主光照射的一侧明亮，背光一侧和下方有柔和的自阴影。停止倒入后，涡旋逐渐平息，奶油缓慢上浮并分层，长时间静置也不会自激翻滚。
5.  倒入点周围的液面有波纹，靠近杯壁时波纹淡出；液面整体不会抬升或下沉。
6.  反复倒入、混合之后，杯中咖啡和奶油的总量与实际倒入量一致，不会凭空变淡或变浓。
7.  相机绕到杯底下面时地面消失，杯子悬浮在渐变背景中，画面没有破面。

**禁止事项：**

*   不用 Three.js、Babylon 或任何渲染库
*   不加载外部贴图、模型、HDR
*   不用 2D 假流体或粒子贴图冒充 3D 体积
*   不用 SSR 或屏幕空间假折射冒充玻璃

请直接输出完整的 `index.html`。
