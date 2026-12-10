// ABOUTME: Superadmin panel for the FinaBill bridge.
// ABOUTME: Stores FinaBill's feedback URL and signing secret (write-only) and
// ABOUTME: shows the signed events this FinaFlow instance sent back.
import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  Link2,
  RefreshCw,
  Send,
  Trash2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function stamp(value: string | null | undefined) {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Never" : date.toLocaleString();
}

export function FinabillBridgePanel() {
  const utils = trpc.useUtils();
  const config = trpc.admin.bridge.get.useQuery();
  const deliveries = trpc.admin.bridge.deliveries.useQuery();

  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (!config.data) return;
    setUrl(config.data.url);
    setEnabled(config.data.enabled);
  }, [config.data]);

  const refresh = () => {
    void utils.admin.bridge.get.invalidate();
    void utils.admin.bridge.deliveries.invalidate();
  };
  const onError = (error: { message: string }) => toast.error(error.message);

  const save = trpc.admin.bridge.save.useMutation({
    onSuccess: result => {
      setSecret("");
      toast.success(
        result.enabled
          ? "Bridge saved and enabled"
          : "Bridge saved (disabled until a URL and secret exist)",
      );
      refresh();
    },
    onError,
  });
  const test = trpc.admin.bridge.test.useMutation({
    onSuccess: result => {
      if (result.ok) toast.success("FinaBill accepted the test event");
      else toast.error(result.detail ?? `FinaBill answered HTTP ${result.status}`);
      refresh();
    },
    onError,
  });
  const clear = trpc.admin.bridge.clearDeliveries.useMutation({
    onSuccess: () => {
      toast.success("Delivery log cleared");
      refresh();
    },
    onError,
  });

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Feedback URL copied");
    } catch {
      toast.error("Could not copy; select the URL manually");
    }
  };

  return (
    <section className="space-y-5">
      <div className="rounded-xl border border-[#E8E0D8] bg-white p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F5EDE6] text-[#C73E1D]">
            <Link2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h3 className="font-serif text-xl font-semibold text-[#2D2A26]">
              FinaBill bridge
            </h3>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              FinaBill issues this instance a feedback URL and a signing secret
              (Software ▸ your FinaFlow instance). Paste both here so FinaFlow
              can report account events back, signed with HMAC-SHA256. The
              secret is encrypted at rest and never shown again.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4 rounded-xl border border-[#E8E0D8] bg-white p-5">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-2">
            <Label htmlFor="bridge-url">FinaBill feedback URL</Label>
            <div className="flex gap-2">
              <Input
                id="bridge-url"
                value={url}
                onChange={event => setUrl(event.target.value)}
                placeholder="https://finabill.example.com/api/webhooks/software/swi_…"
                maxLength={500}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Copy feedback URL"
                onClick={() => void copyUrl()}
                disabled={!url}
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="bridge-secret">Signing secret</Label>
            <Input
              id="bridge-secret"
              type="password"
              autoComplete="off"
              value={secret}
              onChange={event => setSecret(event.target.value)}
              placeholder={
                config.data?.hasSecret ? "Stored — type to replace" : "swhsec_…"
              }
              maxLength={200}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox
              checked={enabled}
              onCheckedChange={value => setEnabled(value === true)}
            />
            Enabled
          </Label>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={test.isPending || !config.data?.url}
              onClick={() => test.mutate()}
            >
              <Send className="mr-2 h-4 w-4" aria-hidden="true" />
              Send test event
            </Button>
            <Button
              className="bg-[#C73E1D] hover:bg-[#A33317]"
              disabled={save.isPending}
              onClick={() =>
                save.mutate({
                  url,
                  enabled,
                  secret: secret.trim() ? secret.trim() : undefined,
                })
              }
            >
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
              Save bridge
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-[#514D49]">
          <span>
            Status:{" "}
            {config.data?.enabled ? (
              <Badge className="bg-[#2E7D32]/10 text-[#2E7D32]">Enabled</Badge>
            ) : (
              <Badge className="bg-[#8D8A87]/10 text-[#8D8A87]">Disabled</Badge>
            )}
          </span>
          <span>
            Secret: {config.data?.hasSecret ? "stored" : "not stored"}
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E8E0D8] bg-white">
        <div className="flex items-center justify-between border-b border-[#E8E0D8] px-4 py-3">
          <h4 className="font-medium text-[#2D2A26]">Recent deliveries</h4>
          <Button
            variant="ghost"
            size="sm"
            className="text-[#C73E1D]"
            disabled={clear.isPending || !deliveries.data?.length}
            onClick={() => clear.mutate()}
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </Button>
        </div>
        {deliveries.isLoading ? (
          <p role="status" className="p-6 text-sm text-muted-foreground">
            Loading deliveries…
          </p>
        ) : !deliveries.data?.length ? (
          <p className="p-6 text-sm text-muted-foreground">
            Nothing sent yet. Save the bridge, then send a test event.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E8E0D8] bg-[#FAF8F5] text-xs uppercase tracking-wide text-[#8D8A87]">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">When</th>
                  <th scope="col" className="px-4 py-3 font-medium">Event</th>
                  <th scope="col" className="px-4 py-3 font-medium">Result</th>
                  <th scope="col" className="px-4 py-3 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E0D8]">
                {deliveries.data.map((row, index) => (
                  <tr key={`${row.at}-${index}`} className="align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-[#514D49]">
                      {stamp(row.at)}
                    </td>
                    <td className="px-4 py-3">
                      <code className="rounded bg-[#FAF8F5] px-1.5 py-0.5 text-xs">
                        {row.event}
                      </code>
                    </td>
                    <td className="px-4 py-3">
                      {row.ok ? (
                        <Badge className="bg-[#2E7D32]/10 text-[#2E7D32]">
                          <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden="true" />
                          Delivered
                        </Badge>
                      ) : (
                        <Badge className="bg-[#C73E1D]/10 text-[#C73E1D]">
                          <XCircle className="mr-1 h-3 w-3" aria-hidden="true" />
                          {row.status ? `HTTP ${row.status}` : "Failed"}
                        </Badge>
                      )}
                    </td>
                    <td className="max-w-md px-4 py-3 text-[#514D49]">
                      {row.detail ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
