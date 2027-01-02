# Blog 和 Wiki 技术文档写作手册

在现有 Markdown 正文中直接使用下列语法。沿用原有目录、文件名、路由和 Frontmatter。示例可整段复制。为方便读屏、搜索和无脚本阅读，先用一句话写明图表结论，正文中解释缩写、坐标轴和单位。标题、标签页名称和寄存器字段尽量简短。

## 快速选择

| 内容 | 写法 | 常用场景 |
| --- | --- | --- |
| 流程、时序、状态 | `mermaid` | 中断处理、任务切换、组件通信 |
| 拓扑与层次 | `dot` 或 `graphviz` | TF 树、依赖图、无向图 |
| 信号与位域 | `wavedrom` | SPI 波形、CAN 帧、STM32 寄存器 |
| 定量数据 | `vega-lite` 或 `vegalite` | 实验曲线、延迟分布、误差矩阵 |
| 只展示某格式的源码 | 围栏首行在语言后加 `source-only` | 教授绘图语法 |
| 并列版本 | `:::tabs` 与 `== 标签` | ROS 2 发行版或多语言实现 |
| 附录 | `:::details 标题`、`:::details-open 标题` | 推导、完整程序、排错记录 |

所有围栏都用独立一行的三个反引号结束。讲解围栏语法时，可以像本手册一样用四个反引号包裹整个示例。图表围栏内的字符不做 Markdown、数学或翻译处理。需要不同语言的说明时，写在围栏外。

## 基础排版

````markdown
## 编码器标定

- [x] 校验方向
- [ ] 测量零偏
- ~~旧参数~~ 已移除

| 项目 | 数值 |
| :--- | ---: |
| 频率 | 1 kHz |

算法说明见 https://example.org/docs ，采样周期为 $T=1/f$。[^rate]

![编码器与轴的相对位置](/encoder.png "图中箭头表示正方向")

$$
v_k=\frac{x_k-x_{k-1}}{T}
$$

[^rate]: 频率以传感器输出为准。
````

标题自动生成锚点和目录编号，跨语言链接请复制站内实际锚点。表格过宽时可横向滚动。图片独占段落，方括号写替代文字，双引号内的标题生成图注。替换示例地址为已有资产路径。脚注标记不要紧贴裸 URL。公式还支持 `\( ... \)`、`\[ ... \]` 和 `math` 围栏，详见[数学公式](markdown-math.md)。不要嵌入原始 HTML、内联脚本、iframe 或外部图表服务。

## GitHub 提示块

标记独占引用的第一行，使用大写英文。每个内部空行也写 `>`。标题和图标由站点提供。

````markdown
> [!NOTE]
> 控制周期为 $T=1\,\mathrm{ms}$。
>
> - 先读取传感器
> - 再更新控制器

> [!TIP]
> 使用 **Debug** 构建观察堆栈。
>
> ```bash
> cmake --build build
> ```

> [!IMPORTANT]
> 先记录工具链版本。

> [!WARNING]
> 刷写前备份当前配置。

> [!CAUTION]
> 清除 Flash 会删除原有数据。

> 未加标记时仍是普通引用。
````

## 标签页和折叠

````markdown
:::tabs group=ros

== Humble

```bash
source /opt/ros/humble/setup.bash
```

== Jazzy

> [!TIP]
> 此处可以插入图片、公式、表格或图表。

:::details 查看话题

```bash
ros2 topic list
```

:::

:::

:::details-open 默认展开的补充推导

在固定频率下 $T=1/f$。

:::
````

- 每个起始标记对应一行 `:::`，由内向外闭合。标记单独成行，标题用纯文本，保留标记后的空格。不要跨列表项、引用或围栏闭合。嵌套最多 16 层。
- `:::tabs` 默认独立。可选的 `group=ros` 使用 1 至 48 个英文字母、数字、下划线或连字符。同一篇文章内同组标签按名称同步，重新加载后回到首项。每组至少一项，名称不要重复，首项之前不放正文。名称最长 120 字符，折叠标题最长 160 字符。
- 左右方向键循环切换，Home 和 End 跳到首尾。正文仍可使用完整 Markdown。禁用脚本时各页依次显示，原生折叠仍可操作。

## 代码与源码下载

````markdown
```cpp title="main.cpp" {3,5-8} line-numbers:10 fold
#include <cstdio>
int main() {
  int old = 1; // [!code --]
  int next = 2; // [!code ++]
  int value = next; // [!code focus]
  std::printf("%d\n", value); // [!code highlight]
  // check timeout // [!code warning]
  // handle invalid input // [!code error]
  return 0;
}
```

```mermaid source-only title="task.mmd"
flowchart LR
  ISR --> Queue
```
````

| 参数 | 语义 |
| --- | --- |
| `title="main.cpp"` 或 `filename="main.cpp"` | 工具栏标题，最长 120 字符。下载仅保留允许的文件名与扩展名，其他按文本保存 |
| `line-numbers` | 省略时也默认显示行号，从 1 开始。用 `line-numbers:10` 或 `line-numbers=10` 指定首行，最多六位 |
| `{3,5-8}` | 从代码实际首行 1 计算，与显示行号无关。区间包含两端，中间不加空格，合计最多 1000 行 |
| `fold` | 初始最多显示约 20 行，底部按钮显示总行数。超过 80 行自动折叠 |
| `no-fold` | 始终完整展示，优先于 `fold`，适合需要连续阅读的示例 |
| `source-only` | 禁用该围栏的图表预览。适用于所有图表别名 |

标记写在对应语言的注释里。`++`、`--` 表示增删，`highlight` 表示高亮，`focus` 让其他行淡化，`error`、`warning` 表示错误或警告。增删只改变展示，复制或下载仍包含两行正文。Shiki 识别的控制注释和显示行号不会进入源码。纯文本回退保留原文。

- 右侧复制按钮和源码下载始终使用完整内容，即使已经折叠或选中部分行。手机端点击「更多操作」可下载、切换自动换行和行号。换行偏好在当前浏览器内记忆，滚动时工具栏跟随当前代码块。
- 双击行号复制单行。依次点选起止行或按住 Shift 点击末行，再点击带行号范围的复制按钮。键盘可用 Shift 加上下键扩展选择，Esc 取消。单个围栏超过 10000 行时不生成交互行号。
- 全屏会临时展开代码，可在 10 至 26 px 之间调整字号或恢复 14 px。退出后恢复原有折叠状态。

推荐语言标识有 `c`、`cpp`、`python`、`bash`、`shell`、`cmake`、`makefile`、`xml`、`yaml`、`json`、`json5`、`toml`、`dockerfile`、`markdown`、`latex`、`matlab`、`rust`、`ts`、`js`、`diff`、`ini` 和 `sql`。`urdf`、`xacro` 复用 XML，`arm`、`arm-asm` 和 `assembly` 使用通用汇编语法。ROS 2 的 `msg`、`srv`、`action` 和带 `ros2-` 前缀的对应标识保留纯文本。未知语言安全回退。元数据只读取前 512 字符，超过 100000 字符的代码跳过高亮。

## Mermaid

按语法关键字选择图种。示例依次为流程、时序、类、状态、实体关系、甘特、思维导图、Git 分支、饼图和时间线。流程布局可用 `LR` 或 `TD`，`subgraph … end` 分组，`style` 指定节点颜色。自定义颜色需要在两种主题下检查对比度。

````markdown
```mermaid
flowchart LR
 subgraph 系统
 A[传感器] --> B{Ready?}
 end
 B -->|Yes| C[控制]
 style A fill:#a5d6ff,color:#172554
```
````

````markdown
```mermaid
sequenceDiagram
 client->>server: 初始化
 server-->>client: ACK
```
````

````markdown
```mermaid
classDiagram
 Robot <|-- MobileRobot
 Robot : +move()
```
````

````markdown
```mermaid
stateDiagram-v2
 [*] --> Start
 Start --> Stop
```
````

````markdown
```mermaid
erDiagram
 ROBOT ||--o{ SENSOR : owns
```
````

````markdown
```mermaid
gantt
 title 计划
 dateFormat YYYY-MM-DD
 section 训练
 Fit :2026-01-01, 3d
```
````

````markdown
```mermaid
mindmap
  root((机器人))
    SLAM
    Control
```
````

````markdown
```mermaid
gitGraph
 commit
 branch dev
 checkout dev
 commit
```
````

````markdown
```mermaid
pie title Time
 "规划" : 40
 "控制" : 60
```
````

````markdown
```mermaid
timeline
 title Events
 2025 : Prototype
 2026 : Release
```
````

只使用以上图种。严格模式下不要使用初始化指令、YAML 配置、HTML 标签、链接、回调或外部图片。建议用简短 ASCII 标识符配合中文标签。单图最多 24000 字符、350 行、350 个节点、300 条边，嵌套深度最多 12。复杂布局可能更早触发预算。

## Graphviz

````markdown
```dot
digraph Control {
  rankdir=LR;
  subgraph cluster_arm {
    label="机械臂";
    A [label="编码器"];
    B [label="控制器", shape=box];
    A -> B [color="#0284c7"];
  }
  B -> C [label="PWM"];
  C [label="电机"];
}
```

```graphviz
graph Network {
  rankdir=TB;
  "主机" -- "交换机" -- "相机";
}
```
````

使用固定的 `dot` 布局。`digraph` 配合 `->`，`graph` 配合 `--`。`rankdir` 控制层次方向，`cluster_` 前缀产生带边框的子图。支持普通文本标签、节点形状、填充和边样式。禁止 HTML 标签、图片、文件路径属性、样式表、链接和外部资源。最多 24000 字符，边、分号、换行和属性起始括号累计最多 500 次。

## WaveDrom

支持标准 JSON 或 JSON5 对象，允许单引号、注释、未加引号的键和尾逗号。不要写赋值语句、函数、表达式或 WaveJS。

````markdown
```wavedrom
{
  signal: [
    ['SPI',
      {name:'时钟', wave:'p.....', node:'.a....'},
      {name:'MOSI', wave:'x.3..x', data:['0xFA'], node:'...b..'}],
    ['Enable', {name:'CS', wave:'10...1'}]
  ],
  edge: ['a~>b 等待'],
  head: {text:'SPI 写入', tick:0},
  config: {hscale:2}
}
```

```wavedrom
{
  "reg":[
    {"bits":1,"name":"EN"},
    {"bits":3,"name":"模式","type":3,"attr":"RW"},
    {"bits":4,"name":"DIV"}
  ],
  "config":{"bits":8,"lanes":1}
}
```
````

- 时序用 `signal`，数组首项为组名时表示分组。`wave` 中 `p` 表示正向时钟，`0`、`1` 表示电平，`.` 保持，`x` 表示未知，`=` 或数字 2 至 9 表示总线段。`data` 顺序给出总线文字。`node` 与波形逐拍对齐，`edge` 引用字母锚点。可配 `period`、`phase`、`head`、`foot` 和 `config.hscale`。最多 96 条波形，每条 256 拍，128 条连线。
- 位域图用 `reg`，从最低位开始列出字段。`bits` 是宽度，`name` 是名称，`attr` 是说明，`type` 是配色编号 0 至 15。`config.bits` 建议等于总位数，`lanes` 指定行数，`hspace` 和 `vspace` 控制间距。最多 128 个字段、256 位、16 行。仅使用内置皮肤。

## Vega-Lite

只接受严格 JSON。把记录放在 `data.values` 内，用 `mark` 选择图形，`encoding` 映射字段。定量值用 `quantitative`，分类用 `nominal`，有序分类用 `ordinal`，时间用 `temporal`。下例用颜色区分两次实验。

### 多曲线图，删除 color 即为单系列。

````markdown
```vega-lite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"},
      {"t": 0, "v": 1, "mode": "B"},
      {"t": 1, "v": 4, "mode": "B"}
    ]
  },
  "mark": {
    "type": "line",
    "point": true,
    "tooltip": true
  },
  "encoding": {
    "x": {
      "field": "t",
      "type": "quantitative"
    },
    "y": {
      "field": "v",
      "type": "quantitative"
    },
    "color": {
      "field": "mode",
      "type": "nominal"
    }
  }
}
```
````

### 散点图

````markdown
```vegalite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"},
      {"t": 0, "v": 1, "mode": "B"},
      {"t": 1, "v": 4, "mode": "B"}
    ]
  },
  "mark": "point",
  "encoding": {
    "x": {
      "field": "t",
      "type": "quantitative"
    },
    "y": {
      "field": "v",
      "type": "quantitative"
    }
  }
}
```
````

### 分组均值柱状图

````markdown
```vega-lite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"},
      {"t": 0, "v": 1, "mode": "B"},
      {"t": 1, "v": 4, "mode": "B"}
    ]
  },
  "mark": "bar",
  "encoding": {
    "x": {
      "field": "mode",
      "type": "nominal"
    },
    "y": {
      "field": "v",
      "type": "quantitative",
      "aggregate": "mean"
    }
  }
}
```
````

### 面积图

````markdown
```vega-lite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"}
    ]
  },
  "mark": "area",
  "encoding": {
    "x": {
      "field": "t",
      "type": "quantitative"
    },
    "y": {
      "field": "v",
      "type": "quantitative"
    }
  }
}
```
````

### 直方图

````markdown
```vega-lite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"},
      {"t": 0, "v": 1, "mode": "B"},
      {"t": 1, "v": 4, "mode": "B"}
    ]
  },
  "mark": "bar",
  "encoding": {
    "x": {
      "field": "v",
      "type": "quantitative",
      "bin": true
    },
    "y": {
      "aggregate": "count"
    }
  }
}
```
````

### 箱线图

````markdown
```vega-lite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"},
      {"t": 0, "v": 1, "mode": "B"},
      {"t": 1, "v": 4, "mode": "B"}
    ]
  },
  "mark": "boxplot",
  "encoding": {
    "x": {
      "field": "mode",
      "type": "nominal"
    },
    "y": {
      "field": "v",
      "type": "quantitative"
    }
  }
}
```
````

### 热力图

````markdown
```vega-lite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"},
      {"t": 0, "v": 1, "mode": "B"},
      {"t": 1, "v": 4, "mode": "B"}
    ]
  },
  "mark": "rect",
  "encoding": {
    "x": {
      "field": "t",
      "type": "ordinal"
    },
    "y": {
      "field": "mode",
      "type": "nominal"
    },
    "color": {
      "field": "v",
      "type": "quantitative"
    }
  }
}
```
````

### 分层图，在同一组坐标轴上叠加折线和散点。

````markdown
```vega-lite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"},
      {"t": 0, "v": 1, "mode": "B"},
      {"t": 1, "v": 4, "mode": "B"}
    ]
  },
  "layer": [
    {
      "mark": "line",
      "encoding": {
        "x": {
          "field": "t",
          "type": "quantitative"
        },
        "y": {
          "field": "v",
          "type": "quantitative"
        }
      }
    },
    {
      "mark": "point",
      "encoding": {
        "x": {
          "field": "t",
          "type": "quantitative"
        },
        "y": {
          "field": "v",
          "type": "quantitative"
        }
      }
    }
  ]
}
```
````

### 并排子图，改用 vconcat 可纵向排列。

````markdown
```vega-lite
{
  "data": {
    "values": [
      {"t": 0, "v": 2, "mode": "A"},
      {"t": 1, "v": 5, "mode": "A"},
      {"t": 2, "v": 3, "mode": "A"},
      {"t": 0, "v": 1, "mode": "B"},
      {"t": 1, "v": 4, "mode": "B"}
    ]
  },
  "hconcat": [
    {
      "mark": "point",
      "encoding": {
        "x": {
          "field": "t",
          "type": "quantitative"
        },
        "y": {
          "field": "v",
          "type": "quantitative"
        }
      }
    },
    {
      "mark": "bar",
      "encoding": {
        "x": {
          "field": "t",
          "type": "quantitative"
        },
        "y": {
          "field": "v",
          "type": "quantitative"
        }
      }
    }
  ]
}
```
````

原生悬停提示来自图形的可访问标签。全屏缩放改变整张图的显示比例，坐标轴和数据域保持不变。建议先汇总大型数据集。仅支持内联值，禁止远端及同源文件 URL、图片、表达式、`transform`、`params`、选择器、自定义配置和脚本。最多 2500 个值、16 个标记定义，二者乘积不超过 16000。显式宽高为 1 至 2000，`maxbins` 等计数最多 100。避免把保留配置键用作记录字段名。

## 阅读和排错

图表靠近视口才加载。窄屏左右滑动查看宽图。点图进入全屏，用滚轮或双指缩放，拖动平移，↺ 复位，Esc 退出。右下角显示缩放比例和复位按钮，桌面端悬停或聚焦时出现，全屏时常驻。顶部可切换图表与源码，下载菜单提供源码、矢量 SVG 和高清 PNG。PNG 最多按三倍分辨率导出，单边最多 8192 像素，总计最多约 1600 万像素。

每个围栏最多 65536 个 UTF-16 代码单元，包含结尾换行，另有各格式的限制。图形过大、输入不合法、超时或依赖不可用时保留源码。先查看源码，检查标记闭合、保留键、JSON 引号和数值范围，再拆小图表。无脚本时仍可阅读源码。更多细节见[扩展维护指南](markdown-extensions.md)。
