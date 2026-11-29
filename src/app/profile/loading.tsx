import PageLoader from "@/components/PageLoader";
import { User } from "lucide-react";

export default function ProfileLoading() {
  return <PageLoader icon={User} label="Loading profile..." tone="purple" />;
}
