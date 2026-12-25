import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { isOptimizableImagePath, publicAssetPath } from '@/lib/assets';
import { resolveRichContent } from '@/lib/rich-content';
import { isSafePopupLink } from '@/lib/popup-targets';
import type { V1RichContentDocument, V1RichContentMark, V1RichContentNode } from '@/types/api';

type RichContentRendererProps = {
  content?: V1RichContentDocument | null;
  legacyBody?: string | null;
  className?: string;
  /** 첫 화면에 뜨는 팝업처럼 첫 그림이 가장 큰 요소인 곳에서만 켠다. 문서의 첫 그림만 바로 불러오고 높은 우선순위를 준다. */
  priorityFirstImage?: boolean;
};

export function RichContentRenderer({ content, legacyBody, className = '', priorityFirstImage = false }: RichContentRendererProps) {
  const document = resolveRichContent(content, legacyBody);
  const priorityKey = priorityFirstImage ? findFirstImageKey(document.content, 'root') : null;
  return (
    <div className={`tm-rich-content ${className}`.trim()}>
      {document.content?.map((node, index) => renderNode(node, `root-${index}`, priorityKey))}
    </div>
  );
}

const isRenderableImage = (node: V1RichContentNode) => node.type === 'image' && Boolean(node.attrs?.src && node.attrs.alt);

/** 크기를 모르는 그림의 자리. `.tm-rich-image-unsized` 가 이 비율로 고정해 그림이 와도 높이가 바뀌지 않는다. */
const UNSIZED_IMAGE = { width: 1200, height: 800 };

const isImageSide = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

function imageDimensions(attrs: V1RichContentNode['attrs']) {
  return isImageSide(attrs?.width) && isImageSide(attrs?.height) ? { width: attrs.width, height: attrs.height } : null;
}

/** `renderNode` 와 같은 규칙으로 만든 키 중, 화면에 그려지는 첫 그림의 키. */
function findFirstImageKey(nodes: V1RichContentNode[] | undefined, parentKey: string): string | null {
  for (const [index, node] of (nodes ?? []).entries()) {
    const key = `${parentKey}-${index}`;
    if (isRenderableImage(node)) return key;
    const nested = findFirstImageKey(node.content, key);
    if (nested) return nested;
  }
  return null;
}

function renderNode(node: V1RichContentNode, key: string, priorityKey: string | null): ReactNode {
  const children = node.content?.map((child, index) => renderNode(child, `${key}-${index}`, priorityKey));
  const style = node.attrs?.textAlign ? { textAlign: node.attrs.textAlign } : undefined;
  switch (node.type) {
    case 'text':
      return <span key={key}>{applyMarks(node.text ?? '', node.marks, key)}</span>;
    case 'paragraph':
      return <p key={key} style={style}>{children?.length ? children : <br />}</p>;
    case 'heading':
      return node.attrs?.level === 3
        ? <h3 key={key} style={style}>{children}</h3>
        : <h2 key={key} style={style}>{children}</h2>;
    case 'bulletList':
      return <ul key={key}>{children}</ul>;
    case 'orderedList':
      return <ol key={key}>{children}</ol>;
    case 'listItem':
      return <li key={key}>{children}</li>;
    case 'blockquote':
      return <blockquote key={key}>{children}</blockquote>;
    case 'horizontalRule':
      return <hr key={key} />;
    case 'hardBreak':
      return <br key={key} />;
    case 'image': {
      if (!node.attrs?.src || !node.attrs.alt) return null;
      const src = publicAssetPath(node.attrs.src);
      const dimensions = imageDimensions(node.attrs);
      return (
        <figure key={key}>
          {/* 작성자가 붙여 넣은 외부 URL 은 최적화기가 못 받아 오므로 원본 그대로 둔다. */}
          <Image
            src={src}
            alt={node.attrs.alt}
            width={(dimensions ?? UNSIZED_IMAGE).width}
            height={(dimensions ?? UNSIZED_IMAGE).height}
            className={dimensions ? undefined : 'tm-rich-image-unsized'}
            sizes="(max-width: 640px) 100vw, 760px"
            loading={key === priorityKey ? 'eager' : 'lazy'}
            fetchPriority={key === priorityKey ? 'high' : undefined}
            unoptimized={!isOptimizableImagePath(src)}
          />
          {node.attrs.title ? <figcaption>{node.attrs.title}</figcaption> : null}
        </figure>
      );
    }
    default:
      return null;
  }
}

function applyMarks(text: string, marks: V1RichContentMark[] | undefined, key: string): ReactNode {
  return (marks ?? []).reduce<ReactNode>((result, mark, index) => {
    const markKey = `${key}-mark-${index}`;
    switch (mark.type) {
      case 'bold': return <strong key={markKey}>{result}</strong>;
      case 'italic': return <em key={markKey}>{result}</em>;
      case 'underline': return <u key={markKey}>{result}</u>;
      case 'strike': return <s key={markKey}>{result}</s>;
      case 'link': {
        const href = mark.attrs?.href;
        if (!href || !isSafePopupLink(href)) return result;
        return href.toLowerCase().startsWith('https://')
          ? <a key={markKey} href={href} target="_blank" rel="noopener noreferrer nofollow">{result}</a>
          : <Link key={markKey} href={href}>{result}</Link>;
      }
      default: return result;
    }
  }, text);
}
