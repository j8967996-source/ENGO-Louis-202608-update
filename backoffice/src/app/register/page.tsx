import { RegisterForm } from "./register-form";

export const metadata = { title: "線上報名表 · El Nido Go" };

// 公開頁(免登入)— 客人自填報名表
export default function RegisterPage() {
  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="mx-auto max-w-xl px-4">
        <RegisterForm />
      </div>
    </div>
  );
}
