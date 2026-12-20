#!/usr/bin/env bash
# 浩宇攻防实验室 · 靶标镜像构建 / 离线导入
#
# 作用：按 scenes/images/images.txt 与 scenes/*/scene.yaml 的声明，逐个构建或导入
# 到 compose 内的 dind 内层 daemon（容器名默认 hysl-dind），镜像名与固定标签保持
# 如 hysl/target-shop-sqli:1.0.0；构建上下文从宿主机源码流式发送，不落宿主机 Docker。
#
# 注意：平台自身启动不依赖靶标镜像，但创建实例时如果镜像不存在，编排一定失败。
# 宿主机 Docker 只用于 docker exec 进入 dind，不承载靶标镜像。
#
# 用法：
#   sudo deploy/build-targets.sh                     # 构建全部靶标镜像
#   sudo deploy/build-targets.sh --scene web-sqli    # 只构建指定场景
#   sudo deploy/build-targets.sh -s web-sqli -s web-upload
#   sudo deploy/build-targets.sh --load /root/offline-targets   # 离线导入 tar
#   sudo deploy/build-targets.sh --list              # 只列出场景与镜像
#
# 环境变量：PULL=never|missing|always（默认 never，适合离线目标机）
set -euo pipefail

# 解析脚本绝对路径（支持任意 cwd、sudo 与软链），并校验依赖库是否随包解压
SCRIPT_PATH="${BASH_SOURCE[0]}"
if command -v readlink >/dev/null 2>&1; then
  SCRIPT_PATH="$(readlink -f -- "${SCRIPT_PATH}" 2>/dev/null || printf '%s' "${BASH_SOURCE[0]}")"
fi
SCRIPT_DIR="$(cd -- "$(dirname -- "${SCRIPT_PATH}")" >/dev/null 2>&1 && pwd -P)" || SCRIPT_DIR=""
COMMON_LIB="${SCRIPT_DIR}/lib/common.sh"
if [[ -z "${SCRIPT_DIR}" || ! -r "${COMMON_LIB}" ]]; then
  cat >&2 <<EOF
[error] 部署脚本不完整：找不到依赖库 lib/common.sh
  当前脚本：${BASH_SOURCE[0]}
  期望路径：${COMMON_LIB}
处理方式：
  1. 解压完整脚本包，保留 lib/common.sh 与 *.sh 的相对目录结构；
  2. 进入解压后的 hysl-deploy-scripts/ 目录执行：sudo ./build-targets.sh
  3. 不要只单独复制某个 .sh 文件到 /root 等目录。
EOF
  exit 1
fi
# shellcheck source=lib/common.sh
source "${COMMON_LIB}"

ROOT=""
LIST=""
LOAD_DIR=""
RECORD_FILE=""
LIST_ONLY=0
MISSING_ONLY=0
PULL="${PULL:-never}"
SCENES=()
IMAGES=()
CONTEXTS=()
SCENE_KEYS=()
OK=()
SKIP=()
FAILED=()

usage() {
  cat <<'EOF'
用法：build-targets.sh [选项]

  -s, --scene KEY    只构建指定场景，可重复或逗号分隔（如 web-sqli,web-upload）
  -l, --load DIR     离线导入 DIR 下的 *.tar / *.tar.gz / *.tgz，不执行构建
      --missing      只构建缺失的镜像（已存在则跳过，幂等）
      --root DIR     源码根目录（默认自动探测仓库根目录或 /opt/hysl/src）
      --pull MODE    docker build 拉取策略：never（默认）/ missing / always
      --record FILE  将成功镜像、镜像 ID、场景写入 TSV（可用于固定 digest）
      --list         只列出场景与镜像，不构建
  -h, --help         显示帮助

环境变量：
  PULL=always        等价于 --pull always

说明：
  镜像名与标签来自 scenes/images/images.txt，并会与 scenes/*/scene.yaml 的
  targets[].image 交叉校验。构建/导入都写入 dind 容器（默认 hysl-dind）的内层 daemon，
  完成后用内层 docker image inspect 校验并输出镜像 ID。
  目标机没有外网时请保持 PULL=never，并先把基础镜像导入 dind（见 scenes/images/README.md）。
EOF
}

while (( $# > 0 )); do
  case "$1" in
    -s | --scene)
      [[ $# -ge 2 ]] || die "$1 需要场景参数"
      IFS=',' read -ra _scenes <<< "$2"
      SCENES+=("${_scenes[@]}")
      shift 2
      ;;
    --scene=*)
      IFS=',' read -ra _scenes <<< "${1#*=}"
      SCENES+=("${_scenes[@]}")
      shift
      ;;
    -l | --load)
      [[ $# -ge 2 ]] || die "$1 需要目录参数"
      LOAD_DIR="$2"
      shift 2
      ;;
    --load=*)
      LOAD_DIR="${1#*=}"
      shift
      ;;
    --root)
      [[ $# -ge 2 ]] || die "--root 需要目录参数"
      ROOT="$2"
      shift 2
      ;;
    --root=*)
      ROOT="${1#*=}"
      shift
      ;;
    --pull)
      [[ $# -ge 2 ]] || die "--pull 需要模式参数"
      PULL="$2"
      shift 2
      ;;
    --pull=*)
      PULL="${1#*=}"
      shift
      ;;
    --record)
      [[ $# -ge 2 ]] || die "--record 需要文件参数"
      RECORD_FILE="$2"
      shift 2
      ;;
    --record=*)
      RECORD_FILE="${1#*=}"
      shift
      ;;
    --list)
      LIST_ONLY=1
      shift
      ;;
    --missing)
      MISSING_ONLY=1
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      die "未知参数：$1（使用 --help 查看用法）"
      ;;
  esac
done

case "${PULL}" in
  never | missing | always) ;;
  *) die "PULL 仅支持 never / missing / always，当前：${PULL}" ;;
esac

resolve_root() {
  if [[ -n "${ROOT}" ]]; then
    local requested="${ROOT}"
    ROOT="$(cd -- "${requested}" 2>/dev/null && pwd)" || die "源码目录不存在：${requested}"
  elif [[ -f "${SCRIPT_DIR}/../scenes/images/images.txt" ]]; then
    ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
  elif [[ -f "${HYSL_SRC_DIR}/scenes/images/images.txt" ]]; then
    ROOT="${HYSL_SRC_DIR}"
  else
    die "未找到 scenes/images/images.txt；请用 --root 指定源码目录（例如 --root /opt/hysl/src）"
  fi
  LIST="${ROOT}/scenes/images/images.txt"
  [[ -f "${LIST}" ]] || die "缺少镜像清单：${LIST}"
}

load_entries() {
  local image context scene_key matched s
  while IFS=$'\t' read -r image context; do
    image="${image%$'\r'}"
    context="${context%$'\r'}"
    [[ -z "${image}" ]] && continue
    [[ "${image}" == \#* ]] && continue
    [[ -n "${context}" ]] || die "镜像清单缺少构建上下文：${image}"
    scene_key="${context#scenes/}"
    scene_key="${scene_key%%/*}"
    if (( ${#SCENES[@]} > 0 )); then
      matched=0
      for s in "${SCENES[@]}"; do
        [[ "${scene_key}" == "${s}" ]] && matched=1
      done
      (( matched == 1 )) || continue
    fi
    IMAGES+=("${image}")
    CONTEXTS+=("${context}")
    SCENE_KEYS+=("${scene_key}")
  done < "${LIST}"
  (( ${#IMAGES[@]} > 0 )) || die "没有匹配的靶标镜像（检查 --scene 参数）"
}

list_targets() {
  printf '%-16s %-40s %s\n' "场景" "镜像" "构建上下文"
  local i
  for i in "${!IMAGES[@]}"; do
    printf '%-16s %-40s %s\n' "${SCENE_KEYS[$i]}" "${IMAGES[$i]}" "${CONTEXTS[$i]}"
  done
}

ensure_dind() {
  require_cmd docker
  require_dind
}

build_images() {
  local i image context scene_key ctx image_id
  for i in "${!IMAGES[@]}"; do
    image="${IMAGES[$i]}"
    context="${CONTEXTS[$i]}"
    scene_key="${SCENE_KEYS[$i]}"
    ctx="${ROOT}/${context}"
    if (( MISSING_ONLY == 1 )); then
      if image_id="$(dind_docker image inspect --format '{{.Id}}' "${image}" 2>/dev/null)"; then
        SKIP+=("${image}|${scene_key}|${image_id}")
        log "已存在，跳过构建：${image}"
        continue
      fi
    fi
    step "构建 ${image}"
    log "场景：${scene_key}，上下文：${context}（流式发送到 dind 内层）"
    if [[ ! -f "${ctx}/Dockerfile" ]]; then
      warn "缺少 Dockerfile：${context}"
      FAILED+=("${image}|${scene_key}|缺少 Dockerfile")
      continue
    fi
    if ! grep -RqsF -- "image: ${image}" "${ROOT}/scenes/${scene_key}"; then
      warn "scene.yaml 未声明镜像 ${image}，请检查 images.txt 与场景声明是否一致"
    fi
    if ! tar -C "${ctx}" -cf - . | dind_docker_stdin build --pull="${PULL}" -t "${image}" -; then
      FAILED+=("${image}|${scene_key}|docker build 失败")
      continue
    fi
    if ! image_id="$(dind_docker image inspect --format '{{.Id}}' "${image}" 2>/dev/null)"; then
      FAILED+=("${image}|${scene_key}|docker image inspect 失败")
      continue
    fi
    OK+=("${image}|${scene_key}|${image_id}")
    log "构建成功：${image}（${image_id}）"
  done
}

load_images() {
  local dir tar i image scene_key image_id
  dir="$(cd -- "${LOAD_DIR}" 2>/dev/null && pwd)" || die "离线目录不存在：${LOAD_DIR}"
  local tars=()
  mapfile -t tars < <(find "${dir}" -maxdepth 1 -type f \
    \( -name '*.tar' -o -name '*.tar.gz' -o -name '*.tgz' \) | sort)
  (( ${#tars[@]} > 0 )) || die "目录中没有 tar 包：${dir}"

  for tar in "${tars[@]}"; do
    step "导入 $(basename "${tar}") 到 dind 内层"
    if dind_docker_stdin load -i - < "${tar}"; then
      log "导入完成：$(basename "${tar}")"
    else
      FAILED+=("$(basename "${tar}")|-|docker load 失败")
    fi
  done

  for i in "${!IMAGES[@]}"; do
    image="${IMAGES[$i]}"
    scene_key="${SCENE_KEYS[$i]}"
    if image_id="$(dind_docker image inspect --format '{{.Id}}' "${image}" 2>/dev/null)"; then
      OK+=("${image}|${scene_key}|${image_id}")
    else
      FAILED+=("${image}|${scene_key}|导入后仍缺少镜像")
    fi
  done
}

write_record() {
  [[ -n "${RECORD_FILE}" ]] || return 0
  local item image scene_key image_id
  {
    printf '# image\timage-id\tscene\n'
    for item in "${OK[@]}" "${SKIP[@]}"; do
      IFS='|' read -r image scene_key image_id <<< "${item}"
      printf '%s\t%s\t%s\n' "${image}" "${image_id}" "${scene_key}"
    done
  } > "${RECORD_FILE}"
  log "镜像 digest 清单已写入：${RECORD_FILE}"
}

print_summary() {
  step "靶标镜像结果清单"
  local item image scene_key image_id
  if (( ${#OK[@]} > 0 )); then
    for item in "${OK[@]}"; do
      IFS='|' read -r image scene_key image_id <<< "${item}"
      printf '  \033[1;32mOK\033[0m   %-42s %-14s %s\n' "${image}" "${scene_key}" "${image_id}"
    done
  fi
  if (( ${#SKIP[@]} > 0 )); then
    for item in "${SKIP[@]}"; do
      IFS='|' read -r image scene_key image_id <<< "${item}"
      printf '  \033[1;36mSKIP\033[0m %-42s %-14s %s\n' "${image}" "${scene_key}" "${image_id}"
    done
  fi
  if (( ${#FAILED[@]} > 0 )); then
    for item in "${FAILED[@]}"; do
      IFS='|' read -r image scene_key image_id <<< "${item}"
      printf '  \033[1;31mFAIL\033[0m %-42s %-14s %s\n' "${image}" "${scene_key}" "${image_id}"
    done
  fi

  printf '\n成功 %d 个，跳过已存在 %d 个，失败 %d 个\n' "${#OK[@]}" "${#SKIP[@]}" "${#FAILED[@]}"
  if (( ${#FAILED[@]} > 0 )); then
    warn "缺少靶标镜像时创建实例一定编排失败；请修复后重试，或使用 --load 导入离线 tar"
    exit 1
  fi
  log "全部靶标镜像已就绪，可以在平台创建实例"
}

main() {
  resolve_root
  load_entries

  if (( LIST_ONLY == 1 )); then
    list_targets
    return 0
  fi

  ensure_dind
  if [[ -n "${LOAD_DIR}" ]]; then
    load_images
  else
    build_images
  fi
  write_record
  print_summary
}

main "$@"
