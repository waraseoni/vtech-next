import PageLoader from "@/components/PageLoader";
import { MessageSquare } from "lucide-react";

export default function MessagesLoading() {
  return <PageLoader icon={MessageSquare} label="Loading messages..." tone="blue" />;
}
