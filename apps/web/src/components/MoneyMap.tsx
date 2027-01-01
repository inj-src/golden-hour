import { Background, Controls, Handle, type NodeProps, Position, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useMemo } from "react";
import type { CaseDetail } from "@/lib/api";
import { bankName, taka } from "@/lib/format";
import { type AccountNode, drawMap } from "@/lib/map";
import { cn } from "cn";

const nodeTypes = { account: AccountCard };

/** Where the stolen money went, account by account, and how much of it is frozen. */
export function MoneyMap({ found }: { found: CaseDetail }) {
  const { nodes, edges } = useMemo(() => drawMap(found), [found]);
  const rows = Math.max(...nodes.map((n) => n.position.y)) / 150 + 1;
  return (
    <div style={{ height: Math.min(520, 140 + rows * 130) }}>
      <ReactFlow key={nodes.length} nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        nodesConnectable={false} nodesDraggable={false} zoomOnScroll={false} preventScrolling={false} proOptions={{ hideAttribution: true }}>
        <Background gap={18} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

function AccountCard({ data }: NodeProps<AccountNode>) {
  const { account, bank, verdict, arrived, left, frozen, isVictim, notOurs } = data;
  const stillHere = arrived - left;
  return (
    <div className={cn("w-52 rounded-lg border bg-card px-3 py-2 text-sm", verdict === "INVOLVED" && "border-stolen/50", frozen > 0 && "border-safe bg-safe/5")}>
      {!isVictim && <Handle type="target" position={Position.Left} className="opacity-0" />}
      <div className="truncate font-medium">{account}</div>
      {bank && <div className="text-xs text-muted-foreground">{bankName(bank)}</div>}
      <div className="mt-1 text-xs">
        {isVictim ? "The victim" : frozen > 0 ? <span className="font-medium text-safe">{taka(frozen)} frozen</span>
          : verdict === "INNOCENT" ? "Looks ordinary, left alone" : stillHere > 0 && bank && notOurs ? `${taka(stillHere)} is at this bank`
          : stillHere > 0 ? <span className="text-stolen">{taka(stillHere)} {bank ? "not frozen" : "gone"}</span> : "All of it moved on"}
      </div>
      {left > 0 || isVictim ? <Handle type="source" position={Position.Right} className="opacity-0" /> : null}
    </div>
  );
}
