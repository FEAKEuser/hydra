import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { PanSouLink, PanSouSearchResult } from "@types";

import { Button, Modal, TextField } from "@renderer/components";

import "./pansou-search-modal.scss";

interface PanSouSearchModalProps {
  visible: boolean;
  gameTitle: string;
  onClose: () => void;
}

const groupOrder = [
  "quark",
  "baidu",
  "aliyun",
  "uc",
  "115",
  "pikpak",
  "xunlei",
  "123",
  "magnet",
  "ed2k",
  "others",
];

export function PanSouSearchModal({
  visible,
  gameTitle,
  onClose,
}: Readonly<PanSouSearchModalProps>) {
  const { t } = useTranslation("game_details");
  const [query, setQuery] = useState(gameTitle);
  const [result, setResult] = useState<PanSouSearchResult | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const groups = useMemo(() => {
    if (!result) return [];
    return Object.entries(result.groups).sort(
      ([left], [right]) =>
        (groupOrder.indexOf(left) < 0
          ? groupOrder.length
          : groupOrder.indexOf(left)) -
        (groupOrder.indexOf(right) < 0
          ? groupOrder.length
          : groupOrder.indexOf(right))
    );
  }, [result]);

  const search = async () => {
    setIsSearching(true);
    setError(false);
    setCopiedUrl(null);
    try {
      setResult(await window.electron.searchPansou(query));
    } catch {
      setError(true);
    } finally {
      setIsSearching(false);
    }
  };

  const openLink = (link: PanSouLink) => {
    void window.electron.openExternal(link.url);
  };

  const copyLink = async (link: PanSouLink) => {
    await window.electron.clipboard.writeText(link.url);
    setCopiedUrl(link.url);
  };

  return (
    <Modal
      visible={visible}
      title={t("pansou_title")}
      description={t("pansou_description")}
      onClose={onClose}
    >
      <div className="pansou-search-modal">
        <div className="pansou-search-modal__search">
          <TextField
            value={query}
            placeholder={t("pansou_placeholder")}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button
            theme="outline"
            onClick={() => void search()}
            disabled={isSearching}
          >
            {isSearching ? t("pansou_searching") : t("pansou_search")}
          </Button>
        </div>

        {error && (
          <p className="pansou-search-modal__message">{t("pansou_error")}</p>
        )}
        {result && !result.configured && (
          <p className="pansou-search-modal__message">
            {t("pansou_not_configured")}
          </p>
        )}
        {result?.configured && groups.length === 0 && (
          <p className="pansou-search-modal__message">{t("pansou_empty")}</p>
        )}

        {groups.map(([diskType, links]) => (
          <section key={diskType} className="pansou-search-modal__group">
            <h4>
              {diskType} · {links.length}
            </h4>
            {links.map((link) => (
              <div key={link.url} className="pansou-search-modal__link">
                <div className="pansou-search-modal__details">
                  <span className="pansou-search-modal__note">
                    {link.note || link.url}
                  </span>
                  {(link.password || link.source) && (
                    <span className="pansou-search-modal__meta">
                      {link.password
                        ? `${t("pansou_password")}: ${link.password}`
                        : ""}
                      {link.password && link.source ? " · " : ""}
                      {link.source}
                    </span>
                  )}
                </div>
                <div className="pansou-search-modal__actions">
                  <Button theme="outline" onClick={() => openLink(link)}>
                    {diskType === "magnet"
                      ? t("pansou_send_torrent")
                      : t("pansou_open")}
                  </Button>
                  <Button theme="outline" onClick={() => void copyLink(link)}>
                    {copiedUrl === link.url
                      ? t("pansou_copied")
                      : t("pansou_copy")}
                  </Button>
                </div>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}
