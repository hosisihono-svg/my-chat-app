"use client";

import {
  useEffect,
  useRef,
  useCallback,
  useState,
  KeyboardEvent,
  FormEvent,
} from "react";
import { useChat, type UIMessage } from "@ai-sdk/react";
import { supabase } from "@/lib/supabase/client";
import type { User } from "@supabase/supabase-js";

const INITIAL_ASSISTANT_MESSAGE =
  "こんにちは！このチャットは OpenAI API（Vercel AI SDK 経由）と連携しています。画面下の入力欄からメッセージを送ると、ストリーミングで返答が表示されます。";

const INITIAL_MESSAGES: UIMessage[] = [
  {
    id: "assistant-initial",
    role: "assistant",
    parts: [{ type: "text", text: INITIAL_ASSISTANT_MESSAGE }],
  },
];

type Conversation = {
  id: string;
  title: string | null;
  created_at: string;
};

// UIMessage から表示用テキストを取得するヘルパー
function getMessageText(message: UIMessage): string {
  return message.parts
    .filter(
      (part): part is { type: "text"; text: string } => part.type === "text"
    )
    .map((part) => part.text)
    .join("");
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState<
    string | null
  >(null);
  const [isSaving, setIsSaving] = useState(false);

  // 入力状態を自分で管理（v5 では useChat が管理しない）
  const [input, setInput] = useState("");

  const savedCountRef = useRef(0);

  const chatResult = useChat({
    messages: INITIAL_MESSAGES,
  });

  const messages = chatResult.messages;
  const sendMessage = chatResult.sendMessage;
  const stop = chatResult.stop;
  const status = chatResult.status;
  const setMessages = chatResult.setMessages;

  const isLoading = status === "streaming" || status === "submitted";

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // ─── 認証状態の取得（クリーンアップを正しく実装） ───
  useEffect(() => {
    let subscription: { unsubscribe: () => void } | null = null;

    const initAuth = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      setUser(session?.user ?? null);
      setAuthLoading(false);

      const { data } = supabase.auth.onAuthStateChange(
        (_event, newSession) => {
          setUser(newSession?.user ?? null);
        }
      );
      subscription = data.subscription;
    };

    void initAuth();

    return () => {
      subscription?.unsubscribe();
    };
  }, []);

  // ─── 会話一覧の取得 ───
  useEffect(() => {
    if (!user) {
      setConversations([]);
      setSelectedConversationId(null);
      return;
    }

    const loadConversations = async () => {
      const { data, error } = await supabase
        .from("conversations")
        .select("id, title, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (!error && data) {
        setConversations(data);
      }
    };

    void loadConversations();
  }, [user]);

  // ─── メッセージのスクロール制御 ───
  useEffect(() => {
    if (!messagesEndRef.current) return;
    messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // ─── メッセージ送信 ───
  const handleSubmit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (!user || !input.trim() || isLoading) return;

      sendMessage({ text: input.trim() });
      setInput("");
    },
    [user, input, isLoading, sendMessage]
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const form = event.currentTarget.closest("form");
      if (form) {
        form.requestSubmit();
      }
    }
  };

  // ─── 新しいメッセージだけを保存（重複・無限ループ防止） ───
  useEffect(() => {
    if (!user) return;
    if (isLoading) return;
    if (messages.length === 0) return;

    const last = messages[messages.length - 1];
    if (last.role !== "assistant") return;
    if (last.id === "assistant-initial") return;

    const unsavedMessages = messages.slice(savedCountRef.current);
    if (unsavedMessages.length === 0) return;

    savedCountRef.current = messages.length;

    const persistChat = async () => {
      setIsSaving(true);

      try {
        let conversationId = selectedConversationId;

        if (!conversationId) {
          const firstUserMessage = unsavedMessages.find(
            (m) => m.role === "user"
          );
          const firstUserText = firstUserMessage
            ? getMessageText(firstUserMessage)
            : "";
          if (!firstUserText) return;

          const title = firstUserText.slice(0, 30);

          const { data, error } = await supabase
            .from("conversations")
            .insert({ user_id: user.id, title })
            .select("id, title, created_at")
            .single();

          if (error || !data) {
            console.error("Failed to create conversation", error);
            return;
          }

          conversationId = data.id;
          setSelectedConversationId(conversationId);
          setConversations((prev) => [data, ...prev]);
        }

        const rows = unsavedMessages
          .filter((m) => m.id !== "assistant-initial")
          .map((m) => ({
            conversation_id: conversationId,
            role: m.role,
            content: getMessageText(m),
          }));

        if (rows.length === 0) return;

        const { error: insertError } = await supabase
          .from("messages")
          .insert(rows);

        if (insertError) {
          console.error("Failed to save messages", insertError);
        }
      } finally {
        setIsSaving(false);
      }
    };

    void persistChat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, isLoading, user]);

  const handleConversationClick = async (conversationId: string) => {
    setSelectedConversationId(conversationId);

    const { data, error } = await supabase
      .from("messages")
      .select("role, content, created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });

    if (error || !data) {
      console.error("Failed to load messages", error);
      return;
    }

    const restoredMessages: UIMessage[] = data.map((m, index) => ({
      id: `${conversationId}-${index}`,
      role: m.role as UIMessage["role"],
      parts: [{ type: "text" as const, text: m.content }],
    }));

    setMessages(restoredMessages);
    savedCountRef.current = restoredMessages.length;
  };

  const handleNewChat = () => {
    setSelectedConversationId(null);
    savedCountRef.current = 0;
    setMessages([...INITIAL_MESSAGES]);
  };

  const handleSignUp = async () => {
    if (!email || !password) return;
    setAuthError(null);
    setAuthLoading(true);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
    });
    setAuthLoading(false);

    if (error) {
      setAuthError(`サインアップに失敗しました: ${error.message}`);
      return;
    }

    if (!data.session) {
      setAuthError(
        "確認メールを送信しました。メール内のリンクを開いてから再度ログインしてください。"
      );
    }
  };

  const handleSignIn = async () => {
    if (!email || !password) return;
    setAuthError(null);
    setAuthLoading(true);
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    setAuthLoading(false);

    if (error) {
      setAuthError(`ログインに失敗しました: ${error.message}`);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setUser(null);
    setConversations([]);
    setSelectedConversationId(null);
    savedCountRef.current = 0;
    setMessages([...INITIAL_MESSAGES]);
  };

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-50">
      {/* サイドバー */}
      <aside className="hidden w-72 flex-col border-r border-zinc-800 bg-zinc-950/80 px-4 py-4 md:flex">
        {/* 認証エリア */}
        <div className="mb-4 space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 text-xs text-zinc-100">
          {authLoading ? (
            <p>認証情報を確認中...</p>
          ) : user ? (
            <div className="space-y-2">
              <p className="text-xs text-zinc-400">ログイン中</p>
              <p className="truncate text-sm font-medium">
                {user.email ?? "No email"}
              </p>
              <button
                type="button"
                onClick={handleSignOut}
                className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs font-medium transition hover:border-zinc-500 hover:bg-zinc-800"
              >
                ログアウト
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-zinc-400">
                Supabase アカウントでログインしてください
              </p>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="メールアドレス"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs outline-none placeholder:text-zinc-600 focus:border-emerald-500"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="パスワード"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs outline-none placeholder:text-zinc-600 focus:border-emerald-500"
              />
              {authError && (
                <p className="text-[10px] text-amber-400">{authError}</p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={authLoading || !email || !password}
                  className="flex-1 rounded-lg bg-emerald-500 px-2 py-1 text-xs font-semibold text-emerald-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  ログイン
                </button>
                <button
                  type="button"
                  onClick={handleSignUp}
                  disabled={authLoading || !email || !password}
                  className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs font-semibold text-zinc-100 hover:border-emerald-500 hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  新規登録
                </button>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="mb-4 flex items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-medium transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
          onClick={handleNewChat}
          disabled={!user}
        >
          + 新しいチャット
        </button>

        <div className="flex-1 space-y-2 overflow-y-auto text-sm text-zinc-400">
          <p className="text-xs font-semibold text-zinc-500">過去のチャット</p>
          {!user && (
            <p className="text-[11px] text-zinc-500">
              ログインすると、ここにチャット履歴が表示されます。
            </p>
          )}
          {user && conversations.length === 0 && (
            <p className="text-[11px] text-zinc-500">
              まだ保存されたチャットはありません。
            </p>
          )}
          {conversations.map((conversation) => (
            <button
              key={conversation.id}
              type="button"
              onClick={() => handleConversationClick(conversation.id)}
              className={`flex w-full flex-col rounded-lg border px-3 py-2 text-left text-xs transition ${
                conversation.id === selectedConversationId
                  ? "border-emerald-500 bg-emerald-500/10 text-emerald-100"
                  : "border-zinc-800 bg-zinc-900/40 text-zinc-300 hover:border-zinc-600 hover:bg-zinc-800"
              }`}
            >
              <span className="truncate text-[13px]">
                {conversation.title ?? "タイトル未設定"}
              </span>
              <span className="mt-1 text-[10px] text-zinc-500">
                {new Date(conversation.created_at).toLocaleString("ja-JP", {
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </button>
          ))}
        </div>

        <div className="mt-4 border-t border-zinc-800 pt-3 text-[11px] text-zinc-500">
          <p className="font-medium text-zinc-300">My Chat App</p>
          <p className="mt-1">
            Supabase でログイン & チャット履歴を保存しています。
          </p>
          {isSaving && (
            <p className="mt-1 text-[10px] text-zinc-400">
              チャット履歴を保存中...
            </p>
          )}
        </div>
      </aside>

      {/* メインコンテンツ */}
      <main className="flex flex-1 flex-col items-center">
        <div className="flex h-full w-full max-w-3xl flex-col px-3 pb-3 pt-4 md:px-6 md:pb-6 md:pt-6">
          {/* ヘッダー */}
          <header className="mb-4 flex items-center justify-between gap-2 border-b border-zinc-800 pb-3">
            <div>
              <h1 className="text-lg font-semibold text-zinc-50 md:text-xl">
                ChatGPT ライクなチャット
              </h1>
              <p className="text-xs text-zinc-500 md:text-sm">
                UI やロジックを拡張して、独自の AI
                チャットアプリに発展させられます。
              </p>
            </div>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-xs font-medium text-emerald-300">
              ベース実装
            </span>
          </header>

          {/* メッセージリスト */}
          <section className="flex-1 space-y-4 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900/40 p-3 md:p-4">
            {messages.map((message: UIMessage) => (
              <div
                key={message.id}
                className={`flex w-full ${
                  message.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm md:max-w-[75%] md:px-4 md:py-3 md:text-base ${
                    message.role === "user"
                      ? "bg-emerald-500 text-emerald-50"
                      : "bg-zinc-800 text-zinc-50"
                  }`}
                >
                  <p className="whitespace-pre-wrap leading-relaxed">
                    {getMessageText(message)}
                  </p>
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl bg-zinc-800 px-3 py-2 text-xs text-zinc-300 md:px-4 md:py-3 md:text-sm">
                  <span className="relative flex h-2 w-8 items-center justify-between">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400 [animation-delay:-0.2s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-500 [animation-delay:-0.1s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400" />
                  </span>
                  考え中…
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </section>

          {/* 入力欄 */}
          <form
            onSubmit={handleSubmit}
            className="mt-4 space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3 shadow-[0_0_0_1px_rgba(15,23,42,0.6)] md:p-4"
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={2}
              placeholder={
                user
                  ? "メッセージを入力して Enter で送信（改行は Shift + Enter）"
                  : "ログインしてからメッセージを送信できます"
              }
              disabled={!user}
              className="w-full resize-none border-none bg-transparent text-sm text-zinc-50 outline-none placeholder:text-zinc-500 disabled:cursor-not-allowed disabled:opacity-60 md:text-base"
            />
            <div className="mt-2 flex items-center justify-between gap-3">
              <p className="text-[10px] text-zinc-500 md:text-xs">
                このベース実装を元に、プロンプト設計やツール呼び出しなどを拡張できます。
              </p>
              {status === "error" && (
                <p className="text-[10px] text-red-400 md:text-xs">
                  エラーが発生しました
                </p>
              )}
              <button
                type="submit"
                disabled={!user || !input.trim() || isLoading}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-emerald-950 shadow-sm transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 md:px-4 md:py-2 md:text-sm"
              >
                送信
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
