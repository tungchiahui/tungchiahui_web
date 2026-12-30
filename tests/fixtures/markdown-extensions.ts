export const mermaidExamples = [
  'flowchart LR\n subgraph 系统\n A[传感器] --> B{Ready?}\n end\n B -->|Yes| C[控制]\n style A fill:#a5d6ff,color:#172554',
  'sequenceDiagram\n client->>server: 初始化\n server-->>client: ACK',
  'classDiagram\n Robot <|-- MobileRobot\n Robot : +move()',
  'stateDiagram-v2\n [*] --> Start\n Start --> Stop',
  'erDiagram\n ROBOT ||--o{ SENSOR : owns',
  'gantt\n title 计划\n dateFormat YYYY-MM-DD\n section 训练\n Fit :2026-01-01, 3d',
  'mindmap\n  root((机器人))\n    SLAM\n    Control',
  'gitGraph\n commit\n branch dev\n checkout dev\n commit',
  'pie title Time\n "规划" : 40\n "控制" : 60',
  'timeline\n title Events\n 2025 : Prototype\n 2026 : Release',
]
export const waveExample =
  "{signal:[['SPI',{name:'时钟',wave:'p.....',node:'.a....'},{name:'MOSI',wave:'x.3..x',data:['0xFA'],node:'...b..'}]],edge:['a~>b 等待']}"
export const registerExample =
  "{reg:[{bits:1,name:'EN'},{bits:3,name:'模式',type:3},{bits:4,name:'DIV'}],config:{bits:8}}"
export const graphExample =
  'digraph G { rankdir=LR; subgraph cluster_arm { label="机械臂"; A [label="编码器"]; B [label="控制器",shape=box]; A -> B [color="#0284c7"]; } }'
export const chartData = [
  { t: 0, v: 2, mode: 'A' },
  { t: 1, v: 5, mode: 'A' },
  { t: 2, v: 3, mode: 'A' },
  { t: 0, v: 1, mode: 'B' },
  { t: 1, v: 4, mode: 'B' },
]
export const chartExample = {
  data: { values: chartData },
  mark: { type: 'line', point: true, tooltip: true },
  encoding: {
    x: { field: 't', type: 'quantitative' },
    y: { field: 'v', type: 'quantitative' },
    color: { field: 'mode', type: 'nominal' },
  },
}
function fence(lang: string, source: string) {
  return `\`\`\`${lang}\n${source}\n\`\`\``
}
export const mermaidFixture = fence('mermaid', mermaidExamples[0] ?? '')
export const mixedFixture = [
  '# Todo',
  '> [!IMPORTANT]\n> **ROS 2** · $E=mc^2$',
  ':::tabs group=ros',
  '== Humble',
  fence(
    'cpp title="main.cpp" {1,3-4} line-numbers:5',
    'int main() { // [!code focus]\n  int n = 1; // [!code ++]\n  return n;\n}',
  ),
  '== Jazzy',
  mermaidFixture,
  ':::',
  ':::tabs group=ros',
  '== Humble',
  'Humble documentation',
  '== Jazzy',
  'Jazzy documentation',
  ':::',
  ':::details-open 寄存器',
  fence('wavedrom', registerExample),
  ':::',
  fence('dot', graphExample),
  fence('wavedrom', waveExample),
  fence('vega-lite', JSON.stringify(chartExample)),
  ':::details Source',
  fence('mermaid source-only', 'graph TD\n A-->B'),
  ':::',
  fence('graphviz', 'digraph { invalid -> }'),
  fence(
    'cpp title="examples/stm32/boards/stm32f407/uart_dma_controller.cpp"',
    Array.from({ length: 86 }, (_, i) => `int counter_${i} = ${i};`).join('\n'),
  ),
  '结尾 · End',
].join('\n\n')
