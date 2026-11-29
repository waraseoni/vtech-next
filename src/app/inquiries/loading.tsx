import PageLoader from "@/components/PageLoader";
import { MessageSquare } from "lucide-react";

export default function InquiriesLoading() {
  return <PageLoader icon={MessageSquare} label="Loading inquiries..." tone="blue" />;
}
