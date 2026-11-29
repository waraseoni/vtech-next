import PageLoader from "@/components/PageLoader";
import { Activity } from "lucide-react";

export default function ActivityLogsLoading() {
  return <PageLoader icon={Activity} label="Loading activity logs..." tone="purple" />;
}
