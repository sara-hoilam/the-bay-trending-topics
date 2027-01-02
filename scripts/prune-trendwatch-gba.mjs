#!/usr/bin/env node
/**
 * GBA-focused Trend Watch: keep Google HK/MO, Baidu, Weibo only.
 * Strips US/GB/JP/SG/IN Google geos and x_twitter; recomputes topicCandidates.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const targetArg = process.argv[2];
const fragPath = targetArg
  ? path.resolve(root, targetArg)
  : path.join(root, "orchestration/fragments/trendwatch.html");
const isFragment = fragPath.endsWith(".html");

const DROP_GOOGLE_GEOS = new Set(["US", "GB", "JP", "SG", "IN"]);
const GBA_GOOGLE_GEOS = new Set(["HK", "MO"]);

function parseVolume(label) {
  if (!label || label === "—") return 0;
  const s = String(label);
  const m = s.match(/([\d.]+)\s*([KkMm])?/);
  if (!m) return 0;
  let n = parseFloat(m[1]);
  const u = (m[2] || "").toUpperCase();
  if (u === "K") n *= 1000;
  if (u === "M") n *= 1_000_000;
  if (s.includes("万")) n *= 10_000;
  if (s.includes("亿")) n *= 100_000_000;
  return Math.round(n);
}

function rankVelocity(rank) {
  return ({ 1: 100, 2: 80, 3: 65, 4: 50, 5: 40 }[rank] ?? 30);
}

function crossPlatformScore(hits) {
  const families = new Set(hits.map((h) => h.platform));
  let score = Math.min(100, 25 * families.size);
  const googleGeos = hits.filter((h) => h.platform === "google_trends").map((h) => h.geo);
  if (googleGeos.some((g) => GBA_GOOGLE_GEOS.has(g))) score = Math.min(100, score + 10);
  if (families.has("google_trends") && families.has("baidu")) score = Math.min(100, score + 10);
  if (families.has("baidu") && families.has("weibo")) score = Math.min(100, score + 5);
  if (googleGeos.filter((g) => GBA_GOOGLE_GEOS.has(g)).length >= 2) score = Math.min(100, score + 5);
  return score;
}

function slugify(title) {
  return String(title)
    .slice(0, 40)
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff]+/g, "-")
    .replace(/^-|-$/g, "") || "topic";
}

function pruneData(data) {
  data.sections = (data.sections || []).filter((s) => s.id !== "x_twitter");

  const google = data.sections.find((s) => s.id === "google_trends");
  if (google) {
    google.subtitle = "GBA · Hong Kong & Macao";
    google.locations = (google.locations || []).filter((loc) => !DROP_GOOGLE_GEOS.has(loc.id));
    const items = google.itemsByLocation || {};
    for (const geo of DROP_GOOGLE_GEOS) delete items[geo];
    google.itemsByLocation = items;
    if (!google.defaultLocationId || DROP_GOOGLE_GEOS.has(google.defaultLocationId)) {
      google.defaultLocationId = "HK";
    }
  }

  // Preserve editorial flags from pre-prune topicCandidates before recomputing.
  const priorCandidates = data.topicCandidates || [];
  const priorByTitle = new Map();
  for (const c of priorCandidates) {
    priorByTitle.set(String(c.displayTitle || "").trim().toLowerCase(), c);
  }

  const rows = [];
  if (google) {
    for (const [geo, items] of Object.entries(google.itemsByLocation || {})) {
      for (const it of items || []) {
        if (!it.title || it.title === "—") continue;
        rows.push({
          platform: "google_trends",
          geo,
          rank: it.rank,
          title: it.title,
          searchVolume: it.searchVolume,
          volumeEstimate: it.volumeEstimate ?? parseVolume(it.searchVolume),
          growthPercent: it.growthPercent ?? 0,
        });
      }
    }
  }
  for (const id of ["baidu", "weibo"]) {
    const sec = data.sections.find((s) => s.id === id);
    if (!sec) continue;
    const pool = [...(sec.items || [])];
    if (id === "weibo") {
      for (const boardRows of Object.values(sec.itemsByBoard || {})) {
        pool.push(...(boardRows || []));
      }
    }
    for (const it of pool) {
      if (!it.title || it.title === "—") continue;
      rows.push({
        platform: id,
        rank: it.rank,
        title: it.title,
        searchVolume: it.searchVolume,
        volumeEstimate: it.volumeEstimate ?? parseVolume(it.searchVolume),
        growthPercent: 0,
      });
    }
  }

  function clusterKey(title) {
    const t = String(title).trim().toLowerCase();
    if (/伊朗|穆杰塔巴|哈梅内伊|美以对伊|美以袭击|美军对伊朗|炸弹之母|镐山|B2轰炸机|B1轰炸机|迪拜传出巨大爆炸|直击美以|特朗普称尚无法确认伊朗|特朗普证实袭击伊朗|特朗普宣称打击伊朗|特朗普称伊朗企图|中国驻伊朗使馆|伊朗前最高安全|伊朗最高领袖|伊朗向以色列|伊朗军方|伊朗对美军|伊朗多处重要桥梁|伊朗有居民区遭空袭|以色列特拉维夫|以色列试图刺杀|美国对伊朗|美国以色列再袭/i.test(t))
      return "cluster:us-israel-iran-strikes-jan2";
    if (/国补退出后部分手机|国补没了 手机|国补没了油车|燃油车退出国补|16万新能源车用国补/i.test(t))
      return "cluster:tradein-guobu-exit-jan2";
    if (/iPhone遭恶意|3\.5亿台iPhone|苹果手机尽快升级/i.test(t))
      return "cluster:iphone-malware-jan2";
    if (/国产大飞机C929/i.test(t))
      return "cluster:c929-jan2";
    if (/比亚迪登顶全球新能源|奇瑞集团2026年销量|吉利汽车集团2026年销量|上汽集团2026全年销售|哪些车企没完成2026|岚图2026全年交付|阿维塔12月交付|方程豹12月销量|12月腾势N8|长安启源2026年销量/i.test(t))
      return "cluster:nev-2026-year-sales-jan2";
    if (/联接中外、沟通世界|讲好中国故事/i.test(t))
      return "cluster:cgtn-10th-xi-jan2";
    if (/中国将继续加大对古巴帮扶/i.test(t))
      return "cluster:china-cuba-aid-jan2";
    if (/第17届金莲花奖/i.test(t))
      return "cluster:macao-golden-lotus-jan2";
    if (/跨年夜1\.5万一晚的酒店/i.test(t))
      return "cluster:hk-nye-hotel-prices-jan2";
    if (/iPhoneAir2机身加厚/i.test(t))
      return "cluster:iphone-air2-jan2";
    if (/^宝马 奔驰$|宝马召回因冷却液泵/i.test(t))
      return "cluster:bmw-benz-jan2";
    if (/迎新文旅热力全开|元旦假期多个热门景点/i.test(t))
      return "cluster:nye-tourism-jan2";
    if (/2027年 中国股市机会/i.test(t))
      return "cluster:a-shares-2027-outlook-jan2";
    if (/内存现货价一个月跌/i.test(t))
      return "cluster:memory-price-drop-jan2";
    if (/AI正在动摇高等教育|导师称论文AI感/i.test(t))
      return "cluster:ai-higher-ed-jan2";
    if (/广州车企逆势十连增/i.test(t))
      return "cluster:guangzhou-auto-jan2";
    if (/小鹏X9全球交付/i.test(t))
      return "cluster:xpeng-x9-jan2";
    if (/昇腾650E适配DeepSeek/i.test(t))
      return "cluster:ascend-deepseek-jan2";
    if (/OpenAI被曝偷传|OpenAI回应打包上传/i.test(t))
      return "cluster:openai-privacy-jan2";
    if (/Anthropic首席技术官致歉|Anthropic因设备检测被诉/i.test(t))
      return "cluster:anthropic-jan2";
    if (/乐道L60全系改配|李斌称中国汽车|李斌宣布漠河|蔚来今年至少建1000座换电站/i.test(t))
      return "cluster:nio-ledo-jan2";
    if (/天神之眼城市领航/i.test(t))
      return "cluster:tian-shen-zhi-yan-jan2";
    if (/全新一代问界M9/i.test(t))
      return "cluster:wenjie-m9-jan2";
    if (/C919累计载客/i.test(t))
      return "cluster:c919-10m-pax-jan2";
    if (/129万抗癌针纳入医保后患者自付/i.test(t))
      return "cluster:cart-yibao-jan1";
    if (/^除夕$|^跨年夜$|^new year's eve$|^new year's day$|^元旦$|happy new year 2027|2027 happy new year|^2027$|除夕煙花|香港烟花|香港最大规模跨年烟花|李家超和太太在尖沙咀|無人機表演|红磡无人|紅磡無人|煙花匯演|^灣仔$|^happy new year$/i.test(t))
      return "cluster:hk-nye-2027-jan1";
    if (/^行李$/i.test(t))
      return "cluster:kowloon-tong-luggage-dec31";
    if (/法院裁定.?恒大|恒大地产集团破产/i.test(t))
      return "cluster:evergrande-bankruptcy-jan1";
    if (/特斯拉第三代人形机器人/i.test(t))
      return "cluster:tesla-optimus-gen3-jan1";
    if (/Grok 5|马斯克新年第一炸|Grok 5测试版/i.test(t))
      return "cluster:grok5-jan1";
    if (/微信官宣新功能/i.test(t))
      return "cluster:wechat-voice-comment-jan1";
    if (/2027新年贺词|新年贺词金句|新年贺词温暖人心|感受家国同心的最美画卷/i.test(t))
      return "cluster:xi-nye-speech-2027";
    if (/天安门广场新年升旗|天安门放飞10000羽|零下12℃挡不住|国旗护卫队迈着铿锵步伐/i.test(t))
      return "cluster:tiananmen-flag-jan1";
    if (/小米汽车2026年交付|雷军回应小米汽车2026年销量|小米12月销量/i.test(t))
      return "cluster:xiaomi-2026-deliveries-jan1";
    if (/比亚迪电子执行董事江向荣/i.test(t))
      return "cluster:byd-electronics-jiang-jan1";
    if (/坐飞机要便宜了/i.test(t))
      return "cluster:air-fuel-surcharge-jan1";
    if (/国防部批日本大学生集体参拜/i.test(t))
      return "cluster:mod-yasukuni-jan1";
    if (/129万抗癌针进医保|129万抗癌针纳入医保/i.test(t))
      return "cluster:cart-yibao-jan1";
    if (/古巴遭袭后劳尔/i.test(t))
      return "cluster:cuba-raul-jan1";
    if (/布油重返90美元/i.test(t))
      return "cluster:oil-trump-iran-jan1";
    if (/腾讯混元合作论文/i.test(t))
      return "cluster:hunyuan-retract-jan1";
    if (/多家车企公布2026年全年交付量|零跑2026年交付|零跑年交付破百万|理想2026年交付|理想汽车累计交付|小鹏汽车12月交付|小鹏连续2个月交付/i.test(t))
      return "cluster:nev-deliveries-2026-jan1";
    if (/天文台|^hko$|香港天文台/i.test(t))
      return "cluster:hko-nye-jan1";
    if (/^司機$/i.test(t))
      return "cluster:hk-drivers-fireworks-jan1";
    if (/^补贴$|^補貼$/i.test(t))
      return "cluster:hk-subsidy-jan1";
    if (/^老人院$/i.test(t))
      return "cluster:hk-elderly-home-jan1";
    if (/百 佳 88 折|百佳88折|惠 康 優惠/i.test(t))
      return "cluster:parknshop-88-jan1";
    if (/^大家 樂$|^大家樂$/i.test(t))
      return "cluster:cafedecoral-jan1";
    if (/新年迎新舰|九江舰官宣/i.test(t))
      return "cluster:jiujiang-ddg-jan1";
    if (/属羊或名字带/i.test(t))
      return "cluster:year-of-goat-tickets-jan1";
    if (/新年启新程 开篇先清朗/i.test(t))
      return "cluster:qinglang-2027-jan1";
    if (/微信鸿蒙版安装量破亿/i.test(t))
      return "cluster:wechat-harmonyos-100m-jan1";
    if (/华为昇腾推理提速/i.test(t))
      return "cluster:huawei-ascend-jan1";
    if (/国产AI芯片份额预计升至八成|地平线单月28\.2万颗超英伟达/i.test(t))
      return "cluster:cn-ai-chips-jan1";
    if (/问界辅助驾驶里程破127亿|问界智驾无忧最高保障/i.test(t))
      return "cluster:wenjie-adas-jan1";
    if (/Anthropic切脊毁书喂AI|科技巨头承认破坏性扫描纸质书/i.test(t))
      return "cluster:anthropic-books-ai-dec31";
    if (/境外AI攻击从企业蔓延至个人|越来越多攻击者尝试入侵银行系统/i.test(t))
      return "cluster:ai-cyber-jan1";
    if (/这是2027第一天的中国/i.test(t))
      return "cluster:china-new-years-day-2027";
    if (/中华儿女血脉相连/i.test(t))
      return "cluster:chinese-diaspora-nye-jan1";
    if (/带着热爱和期许奔赴2027/i.test(t))
      return "cluster:go-2027-nye-jan1";
    if (/普京发表2027年新年/i.test(t))
      return "cluster:putin-nye-2027";
    if (/^八达通$|^八達通$|^渣打銀行$|^渣打$/i.test(t))
      return "cluster:octopus-scb-dec29";
    if (/策划小米SU7对撞测试博主获刑/i.test(t))
      return "cluster:xiaomi-su7-blogger-sentence-dec31";
    if (/华为Mate90系列降价/i.test(t))
      return "cluster:huawei-mate90-cut-dec31";
    if (/2027.“国补”|2027新国补|国补退出利好二手|多平台提前下架手机国补|2027“国补”政策/i.test(t))
      return "cluster:tradein-2027-dec31";
    if (/个税确认今日截止|事关个税专项附加扣除/i.test(t))
      return "cluster:pit-deduction-deadline-dec31";
    if (/金正恩：中国国际地位|金正恩：朝中关系|金正恩最新涉华表态|朝中关系发展目标/i.test(t))
      return "cluster:kim-china-spa-dec31";
    if (/31国发言|古巴民众庆祝美国行动实为AI|美方被曝要求古巴领导人流亡|曝美对古巴行动前索要核心资产|美国对古巴发动战争|安理会紧急会议|安理会吵翻|安理会四常|^古巴$|^cuba$/i.test(t))
      return "cluster:us-cuba-unsc-dec31";
    if (/越来越多攻击者尝试入侵银行系统/i.test(t))
      return "cluster:hkma-bank-cyber-dec31";
    if (/最严.?芯片禁令|出口管制现代化法案/i.test(t))
      return "cluster:us-chip-ban-dec31";
    if (/科技巨头承认破坏性扫描纸质书训练AI|Anthropic遭黑客攻击|马斯克称特斯拉与Anthropic|Anthropic的AI模型可测试股票/i.test(t))
      return "cluster:anthropic-books-ai-dec31";
    if (/马斯克称Grok5已超越/i.test(t))
      return "cluster:grok5-musk-dec31";
    if (/自动驾驶如何改变生活|智驾出事谁负责|2027年起组合驾驶辅助国标/i.test(t))
      return "cluster:adas-liability-dec31";
    if (/比亚迪高管称美国车企没竞争力|每卖出3辆新车2辆是新能源/i.test(t))
      return "cluster:byd-nev-share-dec31";
    if (/总书记的2026 一言一行的力量/i.test(t))
      return "cluster:xi-2026-words-acts-dec31";
    if (/新年贺词里的中国/i.test(t))
      return "cluster:nye-message-china-dec31";
    if (/大疆竞业名单/i.test(t))
      return "cluster:dji-noncompete-dec31";
    if (/教师法修订草案/i.test(t))
      return "cluster:teachers-law-discipline-dec31";
    if (/黄岩岛首次发现高密度文昌鱼/i.test(t))
      return "cluster:huangyan-lancelet-dec31";
    if (/特朗普：强烈感受到普京希望结束冲突/i.test(t))
      return "cluster:trump-putin-call-dec31";
    if (/美“中国军力报告”还是两张皮/i.test(t))
      return "cluster:us-china-military-report-dec31";
    if (/安理会紧急会议|安理会吵翻|安理会四常|美古代表|美国代表举照片|迷你版霍尔木兹|金正恩强烈谴责美国|英法罕见不支持|32分钟闪击|^古巴$|^cuba$|古巴会是下一个|古巴国家主席|大批军机抵达佛州|解放古巴|美国打古巴/i.test(t))
      return "cluster:us-cuba-unsc-dec29";
    if (/退出国补|要不要现在换手机|冰箱、电视、手机、燃油车|2027年汽车国补|明年买新能源车|以旧换新.新目录|2027国补汽车|2027年手机国补|^国补$|全新ET5T国补|手机补贴或靠厂商/i.test(t))
      return "cluster:tradein-2027-dec29";
    if (/香港 寒冷 天氣 警告|寒冷天氣警告|^長者$|寒潮蓝色预警/i.test(t))
      return "cluster:cold-wave-hko-dec29";
    if (/追梦结束14年|追梦格林|anthony davis|draymond green|浓眉勇士|NBA重磅交易|浓眉哥被交易/i.test(t))
      return "cluster:warriors-ad-draymond-dec29";
    if (/吳傑莊|芙蓉泌村|飛鵝山/i.test(t))
      return "cluster:fei-ngo-shan-dec29";
    if (/^八達通$|^渣打銀行$|^渣打$/i.test(t))
      return "cluster:octopus-scb-dec29";
    if (/林玉書|林玉书|33岁台湾女星/i.test(t))
      return "cluster:lin-yushu-dec29";
    if (/数据采集员|对着摄像头表演日结/i.test(t))
      return "cluster:sz-data-collectors-dec29";
    if (/中美日韩APP下载量/i.test(t))
      return "cluster:app-downloads-cn-us-dec29";
    if (/格力宣布家用冰箱/i.test(t))
      return "cluster:gree-fridge-warranty-dec29";
    if (/Meta首席AI官|Meta汪滔/i.test(t))
      return "cluster:meta-wang-ai-dec29";
    if (/AI太费电/i.test(t))
      return "cluster:ai-power-china-dec29";
    if (/从有房住到住好房/i.test(t))
      return "cluster:good-housing-dec29";
    if (/向东看/i.test(t))
      return "cluster:look-east-2026-dec29";
    if (/总书记强调防止新官不理旧账|新官不理旧账/i.test(t))
      return "cluster:xi-new-officials-old-accounts-dec29";
    if (/惠民红利激活年末消费/i.test(t))
      return "cluster:yearend-consumption-dec29";
    if (/吉利千里浩瀚/i.test(t))
      return "cluster:geely-qianli-noa-dec29";
    if (/比亚迪3000座高速闪充|腾势Z/i.test(t))
      return "cluster:byd-denza-dec29";
    if (/摩尔线程/i.test(t))
      return "cluster:moore-threads-dec29";
    if (/智界RX/i.test(t))
      return "cluster:avatr-rx-dec29";
    if (/美国芯片法案预计/i.test(t))
      return "cluster:us-chip-bill-jan1-dec29";
    if (/支付机构将排查AI攻击|Gemini代码被盗/i.test(t))
      return "cluster:ai-bank-hack-dec29";
    if (/特朗普拒绝签署AI芯片|特朗普拒签芯片|特朗普披露拒签芯片|特朗普称芯片法案毫无必要|特朗普强调芯片是中国台湾|特朗普强调芯片都是中国台湾|AI芯片出口法案|芯片管制法案/i.test(t))
      return "cluster:trump-chip-veto-dec28";
    if (/古巴会是下一个|古巴国家主席|大批军机抵达佛州|解放古巴|^古巴$/i.test(t))
      return "cluster:us-cuba-dec28";
    if (/海南省省长|南北通物流园|通风报信/i.test(t))
      return "cluster:hainan-dust-leak-dec28";
    if (/流浪地球|无人矿车|太空采矿|不能满足.?基建狂魔/i.test(t))
      return "cluster:unmanned-mining-space-dec28";
    if (/这些新规1月1日|一批重要新规1月1日/i.test(t))
      return "cluster:jan1-2027-rules-dec28";
    if (/我将无我.?不负人民/i.test(t))
      return "cluster:xi-i-have-no-self-dec28";
    if (/肯德基/i.test(t))
      return "cluster:kfc-hk-deal-dec28";
    if (/六合彩 金 多 寶|金多寶|^mark six$/i.test(t))
      return "cluster:marksix-gold-treasure-dec28";
    if (/梳士巴利道18號|黃斌/i.test(t))
      return "cluster:salisbury-wong-dec28";
    if (/羅湖懲教所/i.test(t))
      return "cluster:lo-wu-csd-dec28";
    if (/这道高三作文题/i.test(t))
      return "cluster:gz-gaokao-essay-dec28";
    if (/曼聯對諾丁漢森林|man utd vs nottm forest/i.test(t))
      return "cluster:manutd-forest-dec28";
    if (/水晶宮對兵工廠|palace vs arsenal/i.test(t))
      return "cluster:palace-arsenal-dec28";
    if (/科芬特里城對切爾西|coventry vs chelsea/i.test(t))
      return "cluster:coventry-chelsea-dec28";
    if (/新城勁爆頒獎禮/i.test(t))
      return "cluster:metro-radio-awards-dec28";
    if (/科技预测|科技 預測/i.test(t))
      return "cluster:tech-forecast-hk-dec28";
    if (/比亚迪智能化发布会/i.test(t))
      return "cluster:byd-intelligent-dec28";
    if (/大厂裁员说成释放去外部生态/i.test(t))
      return "cluster:layoff-euphemism-dec28";
    if (/现售L3架构车无法OTA/i.test(t))
      return "cluster:l3-ota-dec28";
    if (/特朗普再次强调台湾属于中国|所有人都视台湾为中国一部分/i.test(t))
      return "cluster:trump-taiwan-one-china-dec28";
    if (/王楚钦捧杯|王楚钦梁靖崑抢龙旗/i.test(t))
      return "cluster:csl-table-tennis-gz-dec28";
    if (/习近平主席的2026外交足迹|习主席2026外交足迹/i.test(t))
      return "cluster:xi-2026-diplomacy-dec27";
    if (/一组数据看2026中国向上|我国日均token调用量|日均token调用量/i.test(t))
      return "cluster:china-token-1200-dec27";
    if (/黑客用AI攻击多家银企|50多家支付机构遭AI|多家银企直联账户遭AI/i.test(t))
      return "cluster:ai-hack-payments-dec27";
    if (/AI用代码拍片|聊天内容打码被AI/i.test(t))
      return "cluster:gpt63-astra-dec27";
    if (/仓颉输入法发明人朱邦复/i.test(t))
      return "cluster:cangjie-chu-dec27";
    if (/^天氣$|^天气$|weather tomorrow|weather hong kong|cuaca besok/i.test(t))
      return "cluster:hk-weather-dec27";
    if (/阿斯頓維拉對里茲聯|aston villa vs leeds/i.test(t))
      return "cluster:villa-leeds-dec27";
    if (/^口岸$/i.test(t))
      return "cluster:gba-checkpoint-dec27";
    if (/中国学生被骗百万/i.test(t))
      return "cluster:hk-student-scam-thailand-dec27";
    if (/39\.9元一斤的卤牛肉|鲜牛肉43元一斤/i.test(t))
      return "cluster:fake-brisket-dec27";
    if (/幽门螺杆菌/i.test(t))
      return "cluster:h-pylori-dec27";
    if (/迈腾雅阁凯美瑞跌破13万/i.test(t))
      return "cluster:sedan-price-war-dec27";
    if (/iphone20pro|iphone 20 pro/i.test(t))
      return "cluster:iphone20-pro-dec27";
    if (/大陆交换生称台湾邮局/i.test(t))
      return "cluster:taiwan-exchange-student-dec27";
    if (/用AI辅助生成的图片有著作权/i.test(t))
      return "cluster:ai-image-copyright-dec27";
    if (/一个波及全国18省份的跨区域大案/i.test(t))
      return "cluster:fake-pesticide-18-dec27";
    if (/多国受超强厄尔尼诺/i.test(t))
      return "cluster:elnino-dec27";
    if (/杨瀚森/i.test(t))
      return "cluster:yang-hansen-nba-dec27";
    if (/以智能制造激活工业新动能/i.test(t))
      return "cluster:smart-manufacturing-dec27";
    if (/余承东做纯血鸿蒙|何刚回顾余承东/i.test(t))
      return "cluster:harmonyos-yu-dec27";
    if (/纽卡索聯對曼城|newcastle united f.c. vs man city/i.test(t))
      return "cluster:newcastle-mancity-dec27";
    if (/^金融$/i.test(t))
      return "cluster:hk-finance-dec27";
    if (/定期 存款|^定期存款$/i.test(t))
      return "cluster:time-deposit-dec27";
    if (/中日關係|中日关系/i.test(t))
      return "cluster:china-japan-dec27";
    if (/^股災$|^股灾$/i.test(t))
      return "cluster:stock-crash-dec27";
    if (/^戰鬥機$|^战斗机$/i.test(t))
      return "cluster:fighter-jets-dec27";
    if (/白牌车|白牌車/i.test(t))
      return "cluster:white-plate-taxi-dec27";
    if (/850吨书切脊|Anthropic限制大模型|Anthropic购书焚书|马斯克回应xAI与Anthropic/i.test(t))
      return "cluster:anthropic-china-ai-dec26";
    if (/詹姆斯|布朗尼|父子对决|父子同台|湖人對76人|lakers vs 76ers|^nba$|詹姆斯vs詹姆斯|詹姆斯打詹姆斯|詹姆斯赛后/i.test(t))
      return "cluster:nba-lebron-bronny-dec26";
    if (/老百姓的事就是大事/i.test(t))
      return "cluster:xi-livelihood-slogan-dec26";
    if (/车船税即将调整|明年续保交强险|车船税/i.test(t))
      return "cluster:vehicle-vessel-tax-dec26";
    if (/2026这些突破振奋人心/i.test(t))
      return "cluster:2026-breakthroughs-dec26";
    if (/中国AI公司拒绝向Anthropic|Anthropic护栏遭全球抵制|Anthropic被指窃取中韩|Anthropic毁书|多家中国公司出手抵制Anthropic/i.test(t))
      return "cluster:anthropic-china-ai-dec26";
    if (/人类简史作者预言AI|赫拉利说AI不是工具/i.test(t))
      return "cluster:harari-ai-dec26";
    if (/毛主席诞辰|韶山村|重温毛主席向人民挥手/i.test(t))
      return "cluster:mao-birthday-133-dec26";
    if (/央企原董事长、原总经理同日被查|华侨城/i.test(t))
      return "cluster:oct-shenzhen-graft-dec26";
    if (/2027是无春年不宜婚嫁|无春年/i.test(t))
      return "cluster:no-spring-year-gba-dec26";
    if (/说好.“暖冬”为啥寒潮|強烈季候風信號|^寒潮$/i.test(t))
      return "cluster:cold-wave-monsoon-dec26";
    if (/哈利波特|harry potter/i.test(t))
      return "cluster:harry-potter-hbo-dec26";
    if (/加拿大.?永久.?居民/i.test(t))
      return "cluster:canada-pr-hk-dec26";
    if (/大快活/i.test(t))
      return "cluster:cafe-de-coral-dec26";
    if (/^六合彩$/i.test(t))
      return "cluster:marksix-dec26";
    if (/^boxing day$/i.test(t))
      return "cluster:boxing-day-dec26";
    if (/^新闻$|^新聞$/i.test(t))
      return "cluster:hk-news-dec26";
    if (/香港电台|深圳灣口岸/i.test(t))
      return "cluster:rthk-checkpoint-dec26";
    if (/^蝴蝶邨$/i.test(t))
      return "cluster:wutip-estate-dec26";
    if (/奥司他韦普通患者还能吃吗/i.test(t))
      return "cluster:oseltamivir-lancet-dec26";
    if (/有钱不敢花|消费卡壳真正原因/i.test(t))
      return "cluster:consumption-gap-dec26";
    if (/金价今年跌超16%/i.test(t))
      return "cluster:gold-2026-drop-dec26";
    if (/30项硬举措护航民营经济/i.test(t))
      return "cluster:private-economy-30-dec26";
    if (/黄仁勋称中国AI仅落后几纳秒/i.test(t))
      return "cluster:huang-china-ai-ns-dec26";
    if (/前HR称华为应届生躺平两年也养你/i.test(t))
      return "cluster:huawei-hr-grads-dec26";
    if (/马斯克预测5至10年迎全民高收入|月薪5000未来年收入100万/i.test(t))
      return "cluster:musk-high-income-dec26";
    if (/马斯克警告日本/i.test(t))
      return "cluster:musk-japan-decline-dec26";
    if (/广东游客在漠河露营过夜/i.test(t))
      return "cluster:gd-mohe-camping-dec26";
    if (/雷军直播忘关送礼特效|雷军回顾小米汽车这一年|雷军没否认造MPV/i.test(t))
      return "cluster:leijun-xiaomi-dec26";
    if (/中际旭创A股股价创年内新低/i.test(t))
      return "cluster:innolight-ashares-dec26";
    if (/把大病筹款做成灰黑产|1元购.牵出大病筹款/i.test(t))
      return "cluster:sick-fundraising-scam-dec26";
    if (/央视调查网络伪史论乱象/i.test(t))
      return "cluster:cctv-pseudo-history-dec26";
    if (/央视曝光.“空气币”骗局/i.test(t))
      return "cluster:air-coin-scam-dec26";
    if (/小米N70满载极寒|蔚来ET5T小米YU7|小米汽车冬季|冬季南北续航/i.test(t))
      return "cluster:xiaomi-ev-winter-dec26";
    if (/尊界S800智驾保障/i.test(t))
      return "cluster:luxeed-s800-adas-dec26";
    if (/华为nova17|nova17View/i.test(t))
      return "cluster:huawei-nova17-dec26";
    if (/DeepSeek更新图片搜索功能|DeepSeek开放图片搜索/i.test(t))
      return "cluster:deepseek-image-search-dec26";
    if (/长鑫科技首次回购5亿元/i.test(t))
      return "cluster:cxmt-buyback-dec26";
    if (/追觅京东直播|刘强东能救活追觅吗/i.test(t))
      return "cluster:jd-dreame-dec26";
    if (/存储芯片价格或将反转|红米千元机涨到近2000|电脑手机还会涨/i.test(t))
      return "cluster:dram-handset-prices-dec26";
    if (/阿波羅8號/i.test(t))
      return "cluster:apollo8-dec26";
    if (/^生肖$/i.test(t))
      return "cluster:zodiac-dec26";
    if (/瑞幸咖啡|瑞幸香港门店/i.test(t))
      return "cluster:luckin-coffee-dec26";
    if (/Merry christmas|^christmas$|christmas greetings|聖誕好去處|啟德聖誕市集|christmas 2026|圣诞节|^平安夜$|平安 夜|聖誕市集|尖沙咀聖誕燈飾/i.test(t))
      return "cluster:christmas-hk-dec25";
    if (/特朗普将签署芯片|芯片法案暂缓签署|芯片出口管制法案|特朗普暗示否决芯片|特朗普警告对华芯片管制/i.test(t))
      return "cluster:trump-chip-bill-dec25";
    if (/中美.?关税休战|关税休战延期/i.test(t))
      return "cluster:us-china-tariff-truce-dec25";
    if (/医保缴费最低年限/i.test(t))
      return "cluster:medicare-min-years-dec25";
    if (/灵活就业人员.{0,12}住房公积金/i.test(t))
      return "cluster:flexible-housing-fund-dec25";
    if (/1\.6万亿增量市场|数字家庭全产业链/i.test(t))
      return "cluster:digital-home-gba-dec25";
    if (/吴永辉将离开字节|原字节Seed|字节Seed团队已有多次变动|字节花大力气请来的科学家/i.test(t))
      return "cluster:bytedance-wu-seed-dec25";
    if (/寒潮最冷时段|年末寒潮|为何这次寒潮华东/i.test(t))
      return "cluster:cold-wave-dec25";
    if (/七旬老人贷款买880|老两口贷款买880|公司回应老人贷款买880/i.test(t))
      return "cluster:insurance-loan-880-dec25";
    if (/华为财经22岁女员工|^华为财经$|华为供应商被虐/i.test(t))
      return "cluster:huawei-finance-workplace-dec25";
    if (/搞好股市也是捂好/i.test(t))
      return "cluster:stock-market-livelihood-dec25";
    if (/父母为白血病少年冻精/i.test(t))
      return "cluster:sz-leukemia-sperm-dec25";
    if (/人民日报评.?输定了/i.test(t))
      return "cluster:peoples-daily-economy-dec25";
    if (/大食物观/i.test(t))
      return "cluster:big-food-concept-dec25";
    if (/网民用AI编造/i.test(t))
      return "cluster:ai-layoff-rumor-court-dec25";
    if (/人均GDP超10万/i.test(t))
      return "cluster:gdp-per-capita-100k-dec25";
    if (/中一签赚超11万|A股再现.?大肉签/i.test(t))
      return "cluster:ashares-ipo-lottery-dec25";
    if (/ASML游说美国会保中国维修权/i.test(t))
      return "cluster:asml-china-service-dec25";
    if (/马凯硕：中国有力量/i.test(t))
      return "cluster:kishore-china-restraint-dec25";
    if (/被绑架1年多.{0,8}中国公民获救/i.test(t))
      return "cluster:mali-hostages-rescued-dec25";
    if (/研究生培养新方式/i.test(t))
      return "cluster:degree-plus-special-dec25";
    if (/国家发改委等七部门发文/i.test(t))
      return "cluster:ndrc-seven-agencies-dec25";
    if (/京东2026年终奖/i.test(t))
      return "cluster:jd-bonus-2026-dec25";
    if (/小米汽车冬季续航/i.test(t))
      return "cluster:xiaomi-ev-winter-range-dec25";
    if (/华为PuraXView累计销量/i.test(t))
      return "cluster:huawei-puraxview-sales-dec25";
    if (/英伟达部分工程师底薪/i.test(t))
      return "cluster:nvidia-engineer-pay-dec25";
    if (/^天氣$/i.test(t))
      return "cluster:hk-weather-dec25";
    if (/^唐楼$|^唐樓$/i.test(t))
      return "cluster:hk-tonglau-dec25";
    if (/^蝴蝶邨$/i.test(t))
      return "cluster:hk-wudip-estate-dec25";
    if (/^5g$/i.test(t))
      return "cluster:hk-5g-dec25";
    if (/大快活/i.test(t))
      return "cluster:cafe-de-coral-xmas-dec25";
    if (/^滙豐$/i.test(t))
      return "cluster:hsbc-dec25";
    if (/深圳灣口岸/i.test(t))
      return "cluster:sz-bay-checkpoint-dec25";
    if (/香港赛马会|香港賽馬會/i.test(t))
      return "cluster:hkjc-xmas-dec25";
    if (/^新闻$|^新聞$/i.test(t))
      return "cluster:hk-news-dec25";
    if (/^乒乓球$/i.test(t))
      return "cluster:hk-table-tennis-dec25";
    if (/^預測$|^预测$/i.test(t))
      return "cluster:hk-forecast-dec25";
    if (/jewel changi airport/i.test(t))
      return "cluster:changi-jewel-dec25";
    if (/christmas 2026|圣诞节|^平安夜$/i.test(t))
      return "cluster:christmas-hk-dec24";
    if (/clint eastwood|伊斯特伍德|克林特·伊斯特伍德|奇連伊士活|奇 連 伊 士 活/i.test(t))
      return "cluster:eastwood-death-dec24";
    if (/房屋署|百勝角/i.test(t))
      return "cluster:hd-pakshingkok-dec24";
    if (/^駭客$/i.test(t))
      return "cluster:hk-hacker-dec24";
    if (/王楚欽/i.test(t))
      return "cluster:wang-chuqin-dec24";
    if (/阿爾阿里對艾納斯|al-ahli vs al-nassr|^al nassr$/i.test(t))
      return "cluster:alahli-alnassr-dec24";
    if (/^屯門公路$/i.test(t))
      return "cluster:tuen-mun-road-dec24";
    if (/中国移动香港/i.test(t))
      return "cluster:cmhk-dec24";
    if (/Claude智能体失控|Anthropic宣布将对人类实施知识禁运|Anthropic被曝大范围拒答|OpenAI与Anthropic披露AI异常|Anthropic涨超10%|程序员被AI烤到0\.74|建筑师七八万的活 Claude/i.test(t))
      return "cluster:anthropic-claude-embargo-dec24";
    if (/京东注资后追觅|京东清仓追觅|追觅 迪士尼|追觅京东自营|追觅再获6000万/i.test(t))
      return "cluster:jd-dreame-dec24";
    if (/雷军称苹果三星华为|雷军说5家同行|雷军称中国手机市场/i.test(t))
      return "cluster:leijun-phone-giants-dec24";
    if (/山西化工厂|新绛爆炸|新绛化工厂|山西运城一厂区爆炸|山西运城一化工厂|山西运城爆炸|德鑫化工/i.test(t))
      return "cluster:xinjiang-plant-blast-dec24";
    if (/特斯拉Cybercab|特斯拉把自己开给顾客|特斯拉首辆私人版Cybercab/i.test(t))
      return "cluster:tesla-cybercab-dec24";
    if (/DeepSeek招人|DeepSeek开到1000万|DeepSeek 芯片人才|DeepSeek高薪招芯片/i.test(t))
      return "cluster:deepseek-chip-hiring-dec24";
    if (/理想i6|蔚来ET5T/i.test(t))
      return "cluster:li-nio-suv-dec24";
    if (/红果短剧严管AI短剧/i.test(t))
      return "cluster:hongguo-ai-shorts-dec24";
    if (/A股 芯片|芯片股反攻|英伟达芯片出口管制|英伟达 标普|^英伟达$/i.test(t))
      return "cluster:ashares-chips-dec24";
    if (/持刀侵闯中国驻日使馆/i.test(t))
      return "cluster:tokyo-embassy-intruder-dec24";
    if (/广东人家里瓷砖被冻裂/i.test(t))
      return "cluster:gd-tiles-cold-dec24";
    if (/女子卫生巾藏0\.75克K粉|深圳罗湖海关/i.test(t))
      return "cluster:sz-lohu-ketamine-dec24";
    if (/香港航天员黎家盈/i.test(t))
      return "cluster:hk-astronaut-lai-dec24";
    if (/老外专程去华强北/i.test(t))
      return "cluster:huaqiangbei-queue-dec24";
    if (/刘德华演唱会嘉宾谢霆锋|刘德华演唱会唱嗨了/i.test(t))
      return "cluster:andy-lau-hk-concert-dec24";
    if (/陶晶莹遭攻击国台办/i.test(t))
      return "cluster:tao-taiwanaffairs-dec24";
    if (/今年以旧换新惠及超3亿/i.test(t))
      return "cluster:tradein-3bn-dec24";
    if (/事关你的钱袋子/i.test(t))
      return "cluster:yearend-wallets-dec24";
    if (/努力让广大老干部|向广大老干部/i.test(t))
      return "cluster:xi-veteran-cadres-dec24";
    if (/高能同步辐射光源|高能光源纳米级/i.test(t))
      return "cluster:heps-light-source-dec24";
    if (/今年育儿补贴已发放超过2900万/i.test(t))
      return "cluster:childcare-subsidy-29m-dec24";
    if (/捷豹路虎起诉比亚迪|曝比亚迪将发布闪充/i.test(t))
      return "cluster:byd-jlr-flashcharge-dec24";
    if (/曝小米18Ultra项目暂停/i.test(t))
      return "cluster:xiaomi-18ultra-pause-dec24";
    if (/联合国81年迎来首位女掌门/i.test(t))
      return "cluster:un-first-woman-sg-dec24";
    if (/乌拉圭宣布明年起对中国公民免签/i.test(t))
      return "cluster:uruguay-visa-free-dec24";
    if (/中国空间站水资源将实现完全自给/i.test(t))
      return "cluster:css-water-self-suff-dec24";
    if (/以制度确定性提振民企信心/i.test(t))
      return "cluster:sme-confidence-dec24";
    if (/俄国防部宣布24日至26日临时停火/i.test(t))
      return "cluster:russia-christmas-truce-dec24";
    if (/C罗率|C罗连续3届沙超杯/i.test(t))
      return "cluster:ronaldo-saudi-super-cup-dec24";
    if (/长津湖/i.test(t))
      return "cluster:chosin-reservoir-76-dec24";
    if (/二手车商：燃油车客户都去买新能源/i.test(t))
      return "cluster:used-ice-vs-nev-dec24";
    if (/入冬后苹果手机也开始怕冷/i.test(t))
      return "cluster:iphone-cold-screen-dec24";
    if (/苹果2027年预计推出18款新品/i.test(t))
      return "cluster:apple-18-skus-2027-dec24";
    if (/黄仁勋自曝英伟达首聘情报界/i.test(t))
      return "cluster:huang-intel-hire-dec24";
    if (/马拉多纳死亡案/i.test(t))
      return "cluster:maradona-verdict-dec23";
    if (/追觅|京东上线追觅|刘强东为何救俞浩|刘强东决定注资后|俞浩称追觅|俞浩敲开了刘强东|京东为什么救追觅|京东旗下公司间接持股追觅|京东称追觅付出|追觅否认200亿|追觅俞浩回应京东|京东给的钱追觅|京东被曝折扣价回收追觅/i.test(t))
      return "cluster:jd-dreame-dec23";
    if (/NBA第31支球队|NBA扩军：第31支/i.test(t))
      return "cluster:nba-vegas-dec23";
    if (/以色列今后不再需要美国援助|特朗普与以色列新总理|以色列新总理送特朗普/i.test(t))
      return "cluster:trump-israel-dec23";
    if (/寒潮预警发布|新一股寒潮来袭|广东正体验白切鸡式天气|为何史上最强厄尔尼诺年寒潮/i.test(t))
      return "cluster:cold-wave-gba-dec23";
    if (/人类首次完整回收轨道级火箭|SpaceX星舰一塔双捕|马斯克苦寻的“圣杯”/i.test(t))
      return "cluster:starship-double-catch-dec23";
    if (/中国半导体行业协会呼吁反制|半导体协会呼吁别再抱幻想|美国芯片管制遭盟友抵制|特朗普对芯片出口限制法案|光刻机巨头发布声明/i.test(t))
      return "cluster:china-semi-counter-dec23";
    if (/稀土磁鐵|稀土 芯片/i.test(t))
      return "cluster:rare-earth-chips-dec23";
    if (/恒生科技指数上涨/i.test(t))
      return "cluster:hstech-rally-dec23";
    if (/抗癌针/i.test(t))
      return "cluster:cart-medicare-dec23";
    if (/女孩患分离性障碍失明|女童突然失明家长称遭老师/i.test(t))
      return "cluster:sz-school-blindness-dec23";
    if (/朝鲜：已就日本|朝鲜：日本再次暴露|中日关系不存在什么政经分离/i.test(t))
      return "cluster:dprk-japan-dec23";
    if (/中国正式接任金砖/i.test(t))
      return "cluster:brics-china-chair-dec23";
    if (/看中国元首外交的格局与担当/i.test(t))
      return "cluster:xi-g20-diplomacy-dec23";
    if (/巴西就9名中国公民遭迫害/i.test(t))
      return "cluster:brazil-apology-dec23";
    if (/这组数据太提气/i.test(t))
      return "cluster:china-econ-data-dec23";
    if (/曝字节阿里腾讯等预采购英特尔/i.test(t))
      return "cluster:intel-prebuy-dec23";
    if (/多地医保缴费年限/i.test(t))
      return "cluster:medicare-years-dec23";
    if (/苹果2027年新品大爆发|苹果或调整iPhone设计/i.test(t))
      return "cluster:apple-2027-dec23";
    if (/^chatgpt$/i.test(t))
      return "cluster:chatgpt-hk-dec23";
    if (/黄仁勋不提前指定接班人|黄仁勋着手规划英伟达|英伟达将建临时首席运营|标普下调英伟达|^黄仁勋播客$/i.test(t))
      return "cluster:huang-nvidia-succession-dec23";
    if (/蔚来宁德时代押注大圆柱|蔚来宁德时代官宣合作|央视拆了台90万公里蔚来/i.test(t))
      return "cluster:nio-catl-dec23";
    if (/踏雪送暖/i.test(t))
      return "cluster:xi-snow-visit-dec22";
    if (/deepseek将向普通用户收费|deepseek 按量计费|deepseek按量计费不包月|ai收费包月还是按量|deepseek早已开始为商业化铺路/i.test(t))
      return "cluster:deepseek-metered-billing-dec22";
    if (/朗豪坊|朗豪坊斬人|旺角朗豪坊/i.test(t))
      return "cluster:langham-place-panic-dec22";
    if (/羅便臣道|旧山顶道|舊山頂道/i.test(t))
      return "cluster:robinson-road-crash-dec22";
    if (/^冬至$|冬至大如年|冬至四不做|冬至吃饺子|冬至为何|winter solstice|^solstice$/i.test(t))
      return "cluster:winter-solstice-dec22";
    if (/openai发布gptada|gptada|openai发布全新项目voyager/i.test(t))
      return "cluster:openai-gptada-dec22";
    if (/黄仁勋年终信|黄仁勋内部发文致歉|黄仁勋发表致英伟达|黄仁勋展望英伟达/i.test(t))
      return "cluster:huang-nvidia-letter-dec22";
    if (/金正恩：朝鲜进入应对威胁|朝鲜进入应对威胁的战备态势/i.test(t))
      return "cluster:kim-combat-ready-dec22";
    if (/iphone18工艺开倒车|iphone18或因工艺倒退不涨价/i.test(t))
      return "cluster:iphone18-process-price-dec22";
    if (/史上最严对华禁令|美众议院通过芯片管制法案/i.test(t))
      return "cluster:us-china-chip-ban-dec22";
    if (/更多人将有.“第二份养老金”|第二份养老金/i.test(t))
      return "cluster:enterprise-annuity-pilot-dec22";
    if (/^口岸$/i.test(t))
      return "cluster:gba-checkpoint-dec22";
    if (/超强厄尔尼诺/i.test(t))
      return "cluster:super-elnino-dec22";
    if (/聚合力 稳预期 谋共赢|我国培育壮大高质量发展增长极/i.test(t))
      return "cluster:xi-g20-cewc-dec21";
    if (/如何理解.“两个更好统筹”|两个更好统筹/i.test(t))
      return "cluster:cewc-two-better-dec21";
    if (/大帽山|香港寒冷天氣警告|寒冷天氣警告|weather tomorrow|^溫度$|明天的天氣|全国多地气温创下半年新低|大范围雨雪收尾/i.test(t))
      return "cluster:hk-cold-taimoshan-dec21";
    if (/兵工廠對曼聯|arsenal vs man utd|曼聯11分垫底|阿仙奴對曼聯|曼聯對阿仙奴/i.test(t))
      return "cluster:arsenal-manutd-dec21";
    if (/佘詩曼|佘诗曼/i.test(t))
      return "cluster:sheh-mother-obit-dec21";
    if (/高 市 早苗|高市早苗|中国不打第一枪|日本外务省回应高市|特朗普夫人发G20合影高市|安保三文件/i.test(t))
      return "cluster:takaichi-japan-china-dec21";
    if (/曹星如|蔣立昌|蒋立昌/i.test(t))
      return "cluster:mcjin-boxing-dec21";
    if (/利物浦對熱刺|liverpool vs spurs|^liverpool$/i.test(t))
      return "cluster:liv-tot-dec21";
    if (/英伟达回应anthropic|anthropic限制|英伟达两大重磅|英伟达复职黄仁勋|anthropic引众怒|“大睡理论”火到国外|大睡理论/i.test(t))
      return "cluster:nvidia-anthropic-dec21";
    if (/李楠.*鸿蒙|鸿蒙重写|几万美金可以重写鸿蒙|几万美元token写出鸿蒙|写代码不等于做系统/i.test(t))
      return "cluster:linan-harmonyos-dec21";
    if (/江淮汽车开盘跌超7%|江淮召回尊界|尊界V800|江淮汽车宣布召回/i.test(t))
      return "cluster:jac-luxeed-recall-dec21";
    if (/广东交警：非必要尽量不要驾车北上/i.test(t))
      return "cluster:gd-police-hunan-ice-dec21";
    if (/智利总统给深圳水果店/i.test(t))
      return "cluster:chile-sz-fruit-dec21";
    if (/筹款10万元 患者只能拿到1.5万/i.test(t))
      return "cluster:gf-fundraising-cut-dec21";
    if (/上海清退|上海出租车|清退网约车不合规|上海交管部门回应出租车/i.test(t))
      return "cluster:shanghai-taxi-rules-dec21";
    if (/金价有望涨至5000美元/i.test(t))
      return "cluster:gold-5000-dec21";
    if (/美星舰第16次试飞|星舰第16次试飞/i.test(t))
      return "cluster:starship-flight16-dec21";
    if (/商场里的新能源车快只剩华为和小米了/i.test(t))
      return "cluster:ev-mall-stores-dec21";
    if (/公务员等三类人员不得弹性延迟退休|一周4.5天工作制/i.test(t))
      return "cluster:retirement-workweek-dec21";
    if (/为什么说美国必然.“弃台”|美国必然“弃台”/i.test(t))
      return "cluster:us-abandon-taiwan-dec21";
    if (/人民日报谈濒死猪肉|濒死猪肉合格证/i.test(t))
      return "cluster:pork-safety-dec21";
    if (/直接或推动返还群众财物3132.1亿元/i.test(t))
      return "cluster:ccdi-restitution-dec21";
    if (/习近平再次同这些领导人握手交流|从深圳到迈阿密|为世界经济开辟更广阔的发展空间|中国以自身发展为世界提供新机遇/i.test(t))
      return "cluster:xi-g20-handshake-dec20";
    if (/特朗普并非是口误|特朗普称中国台湾|特朗普直接表态台湾属于中国|台舆论称特朗普提中国台湾|特朗普一天两次盛赞中美关系|特朗普说不卖给中国芯片相当荒唐/i.test(t))
      return "cluster:trump-taiwan-china-dec20";
    if (/澳门回归27周年|澳门庆回归升旗仪式/i.test(t))
      return "cluster:macao-handover-27-dec20";
    if (/香港寒冷天氣警告|寒冷天氣警告/i.test(t))
      return "cluster:hk-cold-weather-warning-dec20";
    if (/0摄氏度线都到广东|大风、低温双预警|多地最低气温较历史同期偏低/i.test(t))
      return "cluster:gd-zero-cold-snap-dec20";
    if (/日本地震|日本发生8级|北海道|日本上空出现大量乌鸦/i.test(t))
      return "cluster:japan-quake-dec20";
    if (/微信马赛克无法被AI还原/i.test(t))
      return "cluster:wechat-mosaic-ai-dec20";
    if (/笔记本电脑价格涨疯了|深圳商家回应笔记本电脑涨价|笔记本涨价旧电脑|存储芯片价格拐点|芯片内存涨价/i.test(t))
      return "cluster:laptop-dram-prices-dec20";
    if (/金价震荡下跌|金饰克价年内已暴跌/i.test(t))
      return "cluster:gold-price-drop-dec20";
    if (/能打败沪币的只有港币/i.test(t))
      return "cluster:hkd-vs-sh-dec20";
    if (/美的已经不是原来的美的了/i.test(t))
      return "cluster:midea-market-cap-dec20";
    if (/C919新开沪澳航线|首架空地互联版C919/i.test(t))
      return "cluster:c919-sh-mo-dec20";
    if (/openai astra/i.test(t))
      return "cluster:openai-astra-dec20";
    if (/华为昇腾2027出货目标/i.test(t))
      return "cluster:huawei-ascend-2027-dec20";
    if (/梁文锋投的项目/i.test(t))
      return "cluster:liang-wenfeng-bet-dec20";
    if (/高 市 早苗|高市早苗|中日关系|日本再开历史倒车/i.test(t))
      return "cluster:takaichi-japan-china-dec20";
    if (/免费的HPV疫苗/i.test(t))
      return "cluster:hpv-vaccine-nimm-dec20";
    if (/烂智驾不配收费|好智驾不该免费/i.test(t))
      return "cluster:adas-paid-debate-dec20";
    if (/耐克大中华区营收/i.test(t))
      return "cluster:nike-china-revenue-dec20";
    if (/利物浦對熱刺|liverpool vs spurs|^liverpool$/i.test(t))
      return "cluster:liv-tot-dec20";
    if (/尊界制动踏板|尊界V800|江淮就尊界|让尊界事件|尊界代步|尊界汽车发布召回|中国汽车工业协会回应尊界/i.test(t))
      return "cluster:luxeed-v800-recall-dec20";
    if (/尊界|江淮汽车|江淮：召回|江淮汽车道歉|江淮汽车回应|江淮汽车召回|材料不是尊界|懂车帝/i.test(t))
      return "cluster:luxeed-v800-recall-dec19";
    if (/三农|中央农村工作会议|习近平总书记心系乡村全面振兴|为各国人民谋福祉的历史担当/i.test(t))
      return "cluster:rural-work-conference-dec19";
    if (/外交部连发4个严重|安保三文件|韩国向日本|日本民众集会反对修订/i.test(t))
      return "cluster:japan-security-docs-dec19";
    if (/^考研$|考研时间|2027考研|本研倒挂|大多数985高校已本研倒挂/i.test(t))
      return "cluster:kaoyan-2027-dec19";
    if (/北海道地震|北海道7\.2|日本北海道7\.2|日本7\.2级地震|日本地震画面/i.test(t))
      return "cluster:hokkaido-quake-dec19";
    if (/gemini helium|谷歌发布新模型gemini|谷歌新模型卷性价比/i.test(t))
      return "cluster:gemini-helium-dec19";
    if (/明年5000万部新手机用二手内存|笔记本电脑最高涨价5成|三星有望赢回dram/i.test(t))
      return "cluster:dram-shortage-dec19";
    if (/多省将迎今冬最强暴雪|大风\+冰冻\+低温\+暴雪|四预警齐发|鹅毛大雪/i.test(t))
      return "cluster:china-blizzard-dec19";
    if (/^赛马$|^香港赛马会$|^梁家俊$|奧璇璧/i.test(t))
      return "cluster:hkjc-racing-dec19";
    if (/习近平主席的g20峰会时间|为世界经济开辟更广阔的发展空间|日本最害怕的事还是来了|卢拉解释巴西拒签g20|习近平圆满结束出席g20/i.test(t))
      return "cluster:xi-g20-miami-dec18";
    if (/霍启刚|霍震霆.*港奥委会|霍震霆卸任港奥委会|接棒霍震霆/i.test(t))
      return "cluster:fok-hkoc-dec18";
    if (/英伟达暴涨|英伟达新商业模式|英伟达市值大增/i.test(t))
      return "cluster:nvidia-rally-dec18";
    if (/苹果收紧apple账户|苹果大陆账号换区/i.test(t))
      return "cluster:apple-account-cn-dec18";
    if (/今天夜间将迎降雪|两轮强雨雪|史上最强厄尔尼诺|全国将进入冷冻期/i.test(t))
      return "cluster:china-snow-freeze-dec18";
    if (/^天氣$|^weather$|^冬至$|^冬季$/i.test(t))
      return "cluster:hk-weather-solstice-dec18";
    if (/元旦假期首日火车票/i.test(t))
      return "cluster:nye-rail-tickets-dec18";
    if (/高中生军训14天|大学生军训21天/i.test(t))
      return "cluster:student-military-training-dec18";
    if (/以色列间谍软件公司用ai攻破微信|打码聊天记录不安全|gpt6\.3astra|gpt6\.3打码/i.test(t))
      return "cluster:wechat-gpt-mosaic-dec18";
    if (/每次拆一根内存条|电脑能修就不换|超5000万部新手机或用二手芯片|新手机二手存储|数码产品价格飙升/i.test(t))
      return "cluster:dram-shortage-dec18";
    if (/声称捐百万实为一毛|自称捐款100万实际捐0\.1/i.test(t))
      return "cluster:fake-donation-dec18";
    if (/字节tiktok被欧盟罚|tiktok强烈反对欧委会罚款/i.test(t))
      return "cluster:tiktok-eu-fine-dec18";
    if (/智驾免费将成历史|智驾现阶段该不该收费|智驾开始收费/i.test(t))
      return "cluster:adas-paid-dec18";
    if (/美国四州起诉openai|openai硬件设备延期/i.test(t))
      return "cluster:openai-us-states-dec18";
    if (/deepseek投资一家新成立公司/i.test(t))
      return "cluster:deepseek-newco-dec18";
    if (/美国将向中国出售h200/i.test(t))
      return "cluster:h200-china-sales-dec18";
    if (/美光科技业绩|美光将回购|美光q1/i.test(t))
      return "cluster:micron-earnings-dec18";
    if (/宇树科技35亿买理财/i.test(t))
      return "cluster:unitree-wm-dec18";
    if (/巴西网友震惊满街比亚迪|比亚迪在英国起诉捷豹路虎/i.test(t))
      return "cluster:byd-global-dec18";
    if (/翱然|房協居屋/i.test(t))
      return "cluster:hkhs-ngo-yin-dec18";
    if (/^赛马$|^香港赛马会$|^梁家俊$/i.test(t))
      return "cluster:hkjc-racing-dec18";
    if (/六合彩/i.test(t))
      return "cluster:mark-six-dec18";
    if (/聖誕鐘買滙豐/i.test(t))
      return "cluster:hsbc-xmas-bell-dec18";
    if (/女子被领导叫乖宝/i.test(t))
      return "cluster:guaibao-workplace-dec18";
    if (/中国公民在智利遭|一名中国公民在智利/i.test(t))
      return "cluster:chile-shooting-dec18";
    if (/中国留学生死亡数月|死亡数月留学生/i.test(t))
      return "cluster:uk-student-death-dec18";
    if (/快手下架3740|人民日报评快手被查罚|幽灵外卖/i.test(t))
      return "cluster:kuaishou-food-dec18";
    if (/mrna癌症疫苗|moderna大涨|moderna盘前/i.test(t))
      return "cluster:moderna-mrna-dec18";
    if (/充电宝新国标|实探新国标充电宝|充电宝容量不是越大越好/i.test(t))
      return "cluster:powerbank-3c-dec18";
    if (/习近平圆满结束出席g20|共享中国机遇|习近平出席美国总统特朗普举行的晚宴|王毅：中美元首晚宴|中美元首晚宴|中美元首迈阿密会晤|特朗普突然结束发言|毛宁发布中美元首|中美元首达成重要共识|特朗普：美国愿向中国出口更多芯片|特朗普：不支持台湾|特朗普点名赖清德|特朗普点名棒打|特朗普冒雨离开|特朗普g20晚宴语出惊人|特朗普g20散场前突然|美方不支持台湾地区领导人|中方回应巴西拒绝联署g20|g20经贸合作|中方回应中日领导人在g20|多国政要现场边吃|从深圳到迈阿密|习近平出席g20|g20会场|g20晚宴|唐納·川普|唐纳·川普|^g20$|中国农产品进口的g20|g20合影|特朗普要求g20|普京：俄罗斯已准备好实现和平|高市早苗|特朗普没时间与高市|特朗普没叫高市|高市热盼的35分钟|特朗普海湖庄园设g20|一图了解g20|习近平迈阿密/i.test(t))
      return "cluster:xi-trump-miami-dinner-dec16";
    if (/全国统一大市场/i.test(t)) return "cluster:unified-national-market-dec17";
    if (/羊年春晚|绵绵吉祥|央视春晚主题/i.test(t)) return "cluster:cctv-gala-2027-dec17";
    if (/算力要吃掉8个三峡|到2030年全国算力/i.test(t)) return "cluster:compute-power-grid-dec17";
    if (/史上最强厄尔尼诺|雨雪冰冻来袭|全国将进入冷冻期|国家级低温心脑血管/i.test(t))
      return "cluster:elnino-freeze-dec17";
    if (/啟德智慧綠色集體運輸|綠色智軌|启德智慧绿色/i.test(t))
      return "cluster:kai-tak-art-dec17";
    if (/利物浦對伯恩茅斯|liverpool vs bournemouth/i.test(t))
      return "cluster:liv-bou-efl-dec17";
    if (/吴克群、明道|吴克群、明道等遭威胁/i.test(t))
      return "cluster:tao-taiwan-artists-dec17";
    if (/AI递归自我改进|预计AI变革性影响科学研究|明年AI带来的冲击感/i.test(t))
      return "cluster:anthropic-rsi-dec17";
    if (/中兴通讯拟向长鑫香港/i.test(t)) return "cluster:zte-cxmt-hk-dec17";
    if (/^honor$/i.test(t)) return "cluster:honor-phones-hk-dec17";
    if (/^老年$|^老人院$|^心臟$/i.test(t)) return "cluster:hk-elderly-health-dec17";
    if (/^定期存款$/i.test(t)) return "cluster:hk-time-deposits-dec17";
    if (/^housing$/i.test(t)) return "cluster:hk-housing-dec17";
    if (/^赛马$|^潘頓$/i.test(t)) return "cluster:hk-racing-dec17";
    if (/两只A股提前锁定退市/i.test(t)) return "cluster:ashares-delist-dec17";
    if (/中央多部门集中增设省部级新闻发言人/i.test(t))
      return "cluster:ministry-spokespeople-dec17";
    if (/海底捞奖励一线员工/i.test(t)) return "cluster:haidilao-gold-dec17";
    if (/特朗普：若美不卖 中国很快能造好芯片/i.test(t))
      return "cluster:trump-china-chips-dec17";
    if (/微信崩了/i.test(t)) return "cluster:wechat-outage-dec16";
    if (/民航局回应.?充电宝|新国标充电宝|充电宝新国标|被机场拦下的充电宝|人民日报评充电宝|充电宝1年半3个新规/i.test(t))
      return "cluster:powerbank-3c-dec16";
    if (/个人养老金/i.test(t)) return "cluster:personal-pension-dec16";
    if (/seedance/i.test(t)) return "cluster:seedance-26-dec16";
    if (/梁汝波|字节视频生成token|字节大模型业务arr|字节跳动ceo梁汝波|字节30美元旧芯片|字节预告seedance|字节高性能算力/i.test(t))
      return "cluster:bytedance-liang-rabo-dec16";
    if (/^doomsday$|復仇者聯盟5|复联5|avengers doomsday|^dr doom$/i.test(t))
      return "cluster:avengers-doomsday-dec16";
    if (/openai估值/i.test(t)) return "cluster:openai-valuation-dec16";
    if (/法拍房/i.test(t)) return "cluster:foreclosure-homes-dec16";
    if (/电脑价格|游戏本涨价|笔记本电脑价格|内存疯涨|明年电脑价格/i.test(t))
      return "cluster:pc-price-surge-dec16";
    if (/^司機$|^司机$/i.test(t)) return "cluster:taipo-road-crash-dec15";
    if (/高市被提醒想想蘑菇云/i.test(t)) return "cluster:takaichi-nuclear-dec16";
    if (/从深圳到迈阿密|习近平出席g20|g20会场|g20晚宴|唐納·川普|唐纳·川普|^g20$|中国农产品进口的g20|g20合影|特朗普要求g20|普京：俄罗斯已准备好实现和平|高市早苗|特朗普没时间与高市|特朗普海湖庄园设g20|一图了解g20|习近平迈阿密/i.test(t))
      return "cluster:g20-miami-dec15";
    if (/ios\s*27\.3|你升级ios27\.3|苹果国行ai|国行iphone地震预警|ios27\.3更新包/i.test(t))
      return "cluster:ios273-apple-intelligence-dec15";
    if (/icloud 送apple tv|^apple tv$/i.test(t))
      return "cluster:apple-tv-icloud-promo-dec15";
    if (/宇树科技/i.test(t)) return "cluster:unitree-idle-cash-dec15";
    if (/大埔公路/i.test(t)) return "cluster:taipo-road-crash-dec15";
    if (/長者.?生活.?津貼|长者生活津贴/i.test(t)) return "cluster:hk-oala-dec15";
    if (/趙.?早.?兒|赵早儿|26岁女演员意外离世/i.test(t)) return "cluster:zhao-zaoer-obit-dec15";
    if (/^skydive$/i.test(t)) return "cluster:openai-skydive-dec15";
    if (/deepseek再次出现api/i.test(t)) return "cluster:deepseek-api-outage-dec15";
    if (/香港将迎历年规模最大跨年烟花/i.test(t)) return "cluster:hk-nye-fireworks-dec15";
    if (/华强北排队买相机/i.test(t)) return "cluster:sz-huaqiangbei-cameras-dec15";
    if (/问界新m7/i.test(t)) return "cluster:wenjie-m7-launch-dec15";
    if (/a股再度上演大奇迹日/i.test(t)) return "cluster:ashares-miracle-day-dec15";
    if (/暴雪大暴雪冻雨|南方多地为何齐迎暴雪/i.test(t)) return "cluster:china-blizzard-dec15";
    if (/上海市副市长卢山率团抵台/i.test(t)) return "cluster:shanghai-taipei-forum-dec15";
    if (/六大行集体发声/i.test(t)) return "cluster:big-six-banks-cewc-dec15";
    if (/车企智驾收费/i.test(t)) return "cluster:adas-paid-packages-dec15";
    if (/巴基斯坦防长：肯定会引进歼-35/i.test(t)) return "cluster:pakistan-j35-dec15";
    if (/ai或让癌症3年内迎来突破/i.test(t)) return "cluster:ai-cancer-3yr-dec15";
    if (/特斯拉员工工作10年的奖励/i.test(t)) return "cluster:tesla-10yr-gift-dec15";
    if (/新国标充电宝卖到400|已购合规3c充电宝|充电宝新国标/i.test(t))
      return "cluster:powerbank-3c-dec15";
    if (/养老“钱袋子”|养老.?钱袋子|提高养老金|向待遇较低群体倾斜/i.test(t))
      return "cluster:pension-raise-dec15";
    if (/会宁|甘肃.*5\.8|甘肃.*地震|习近平对甘肃|救援力量赶赴震区|紧急拨付1\.4亿|地震预警信息|拦停在途列车|拦停列车|会宁未来三天|甘肃6380间|各方物资持续运抵会宁|多部门向甘肃调拨1000套救灾板房/i.test(t))
      return "cluster:gansu-huining-quake-dec14";
    if (/消费税|应税消费品征收/i.test(t))
      return "cluster:consumption-tax-dec14";
    if (/whatsapp|meta旗下应用出现大范围|meta.*中断/i.test(t))
      return "cluster:whatsapp-outage-dec14";
    if (/习近平会见德国总理默茨|默茨/i.test(t))
      return "cluster:xi-merz-g20-dec14";
    if (/高市早苗|特朗普没时间与高市|特朗普海湖庄园设g20|一图了解g20|习近平迈阿密/i.test(t))
      return "cluster:g20-miami-takaichi-dec14";
    if (/提高养老金|向待遇较低群体倾斜/i.test(t))
      return "cluster:pension-raise-dec14";
    if (/中央财办：关键时刻|证监会：加力发挥|国家队.*稳市|平准基金/i.test(t))
      return "cluster:ashares-stabilization-dec14";
    if (/努力稳住房地产市场/i.test(t))
      return "cluster:property-stabilize-dec14";
    if (/孙颖莎|王楚钦男单|世界乒联最新排名/i.test(t))
      return "cluster:wtt-rankings-dec14";
    if (/跨界车企退出|贾跃亭|法拉第未来|恒大汽车正式告别港股|恒大汽车/i.test(t))
      return "cluster:ev-crossover-exit-dec14";
    if (/gpt-?6\.3|gpt6\.3|chatgpt6\.3|马赛克已经挡不住gpt|astra还原文字马赛克/i.test(t))
      return "cluster:gpt63-dec14";
    if (/甘比|霍啟仁|霍启仁|霍啟山|霍启山|娜然|朱玲玲|郭晶晶霍启刚/i.test(t))
      return "cluster:fok-wedding-dec14";
    if (/明天的天氣|weather tomorrow|^weather$|^天氣$/i.test(t))
      return "cluster:hk-weather-dec14";
    if (/广东人降温/i.test(t))
      return "cluster:gd-cold-dec14";
    if (/ai手表卖爆/i.test(t))
      return "cluster:sz-ai-watch-dec14";
    if (/特斯拉fsd终于要进中国/i.test(t))
      return "cluster:tesla-fsd-china-dec14";
    if (/奥迪a6l/i.test(t))
      return "cluster:audi-a6l-dec14";
    if (/中国囤的黄金|黄金储备达/i.test(t))
      return "cluster:china-gold-reserves-dec14";
    if (/3年期和5年期银行定期|^利息$/i.test(t))
      return "cluster:deposit-rates-dec14";
    if (/大快活|蛇羹/i.test(t))
      return "cluster:fairwood-snake-soup-dec14";
    if (/电视开机还有广告|开机广告/i.test(t))
      return "cluster:tv-boot-ads-dec14";
    if (/已购合规3c充电宝|充电宝新国标/i.test(t))
      return "cluster:powerbank-3c-dec14";
    if (/中方回应塞尔维亚军工厂/i.test(t))
      return "cluster:serbia-factory-dec14";
    if (/银行抢着给上市公司送贷款/i.test(t))
      return "cluster:buyback-loans-dec14";
    if (/我国成功发射卫星互联网/i.test(t))
      return "cluster:satnet-launch-dec14";
    if (/华为昇腾利好/i.test(t))
      return "cluster:huawei-ascend-dec14";
    if (/水晶宮對曼聯|palace vs man utd/i.test(t))
      return "cluster:cry-mun-dec14";
    if (/兵工廠對伯恩茅斯/i.test(t))
      return "cluster:ars-bou-dec14";
    if (/曼城對切爾西|man city vs chelsea/i.test(t))
      return "cluster:mci-che-dec14";
    if (/利物浦對里茲聯/i.test(t))
      return "cluster:liv-lee-dec14";
    if (/科芬特里城對阿斯頓維拉/i.test(t))
      return "cluster:cov-avl-dec14";
    if (/习近平将赴美国出席G20|特朗普谈中方将出席G20|#习近平将赴美国出席G20峰会#/i.test(t))
      return "cluster:xi-g20-miami-dec11";
    if (/王晓东被|中纪委连打两.?虎/i.test(t))
      return "cluster:ccdi-wang-xiaodong-dec11";
    if (/哔哩哔哩被约谈|B站因电诈|B站反诈主体/i.test(t))
      return "cluster:bilibili-fraud-talk-dec11";
    if (/国常会：靠前发力|数读中央经济工作会议|中央明确明年继续提高养老金|中央定调生育政策|适当提高退休人员基本养老金/i.test(t))
      return "cluster:cewc-state-council-dec11";
    if (/OpenAI在华成立首家子公司/i.test(t))
      return "cluster:openai-china-sub-dec11";
    if (/英伟达芯片改售为租|黄仁勋认错英伟达调整芯片|英伟达将保留芯片所有权|曝英伟达AI商业模式|黄仁勋本月第三次|美议员称黄仁勋|黄仁勋被指不懂AI/i.test(t))
      return "cluster:nvidia-lease-model-dec11";
    if (/panchi君|^punch$|小猴Punch去世|punch the monkey|punch 猴子/i.test(t))
      return "cluster:punch-monkey-dec11";
    if (/特別天氣提示|^weather$|^hko$|^天气$|林超英|cold front|^rain$|observatory/i.test(t))
      return "cluster:hk-special-weather-dec11";
    if (/消费券/i.test(t)) return "cluster:hk-consumption-voucher-dec11";
    if (/拟禁止在飞机上使用充电宝/i.test(t)) return "cluster:cabin-powerbank-dec11";
    if (/杨利伟：2030/i.test(t)) return "cluster:yang-liwei-moon-dec11";
    if (/央行：坚定维护股票/i.test(t)) return "cluster:pboc-markets-dec11";
    if (/中国汽车如何|托马斯不必为西方汽车|德国博主试驾中国车|前TopGear主持人称中国汽车|英国车评人称中国汽车|多位海外博主试驾理想/i.test(t))
      return "cluster:china-auto-global-dec11";
    if (/两名女兵雨中下直升机|雨再大我都要来|雨后神图|歼10舱内视角/i.test(t))
      return "cluster:zhuhai-airshow-public-dec11";
    if (/幼儿园要招2岁娃/i.test(t)) return "cluster:kinder-2yo-sz-dec11";
    if (/12306突现0.5元高铁票/i.test(t)) return "cluster:gz-rail-half-yuan-dec11";
    if (/手机还是便宜不了|手机内存成本暴涨|卢伟冰：每个手机厂商|卢伟冰 手机厂商/i.test(t))
      return "cluster:phone-memory-cost-dec11";
    if (/wtt 香港/i.test(t)) return "cluster:wtt-hk-finals-dec11";
    if (/^muse$|muse ai/i.test(t)) return "cluster:meta-muse-hk-dec11";
    if (/波司登撤下谷爱凌|波司登下架谷爱凌/i.test(t))
      return "cluster:bosideng-gu-dec11";
    if (/^雨$|^hko$|^weather$|^天空$|^紅雨$|^红雨$|^天气$|^rain$|cold front|林超英|冷鋒|冷锋|hk observatory|天文台|^天氣$/i.test(t))
      return "cluster:hk-rain-cold-front-dec10";
    if (/加息|美國加息|最優惠利率|香港加息/i.test(t))
      return "cluster:hk-prime-rate-dec10";
    if (/^muse$|muse ai|meta muse/i.test(t))
      return "cluster:meta-muse-hk-dec10";
    if (/中央经济工作会议|2026中央经济工作会议|适当提高退休人员基本养老金|大力提振消费|明年继续.?国补|家电国补告急|适当提高城乡居民基础养老金|提高劳动报酬和居民收入|促进投资止跌回稳|年底前向几类困难群众|努力稳住房地产市场|涉企重大政策调整|加强对AI就业影响|创新是引领发展的第一动力|AI赋能千行百业/i.test(t))
      return "cluster:cewc-dec10";
    if (/梁傑財|梁杰财|梁杰才|jacky liang|陈冲悼念梁杰财|奥巴马发帖不提梁杰财|屋顶上的韩国人|特朗普母亲79岁|梁杰财表弟|特朗普称梁杰财/i.test(t))
      return "cluster:nyc-chef-liang-dec10";
    if (/华春莹.*和韵梅瓶|和韵梅瓶/i.test(t))
      return "cluster:hua-chunying-hk-vase-dec10";
    if (/小米18|雷军来不及赶到小米18|雷军预热小米18|雷军头像小米18|小米18定价|小米18比17|小米18碎冰紫|小米18传奇/i.test(t))
      return "cluster:xiaomi-18-dec10";
    if (/华为星芒|星芒O1Pro|星芒降价|星芒首批用户/i.test(t))
      return "cluster:huawei-xingmang-dec10";
    if (/禁止进口中国汽车|美将禁止进口中国汽车|外交部回应美禁止/i.test(t))
      return "cluster:us-china-auto-ban-dec10";
    if (/英伟达CFO|黄仁勋放弃|黄仁勋|英伟达/i.test(t))
      return "cluster:nvidia-huang-dec10";
    if (/甲亢哥.*深圳|甲亢哥在深圳|甲亢哥直呼中国机器人/i.test(t))
      return "cluster:mrbeast-sz-robots-dec10";
    if (/wtt 香港總決賽|^wtt$/i.test(t))
      return "cluster:wtt-hk-finals-dec10";
    if (/土瓜灣水浸/i.test(t))
      return "cluster:tokwawan-flood-dec10";
    if (/顺丰道歉/i.test(t))
      return "cluster:sf-express-apology-dec10";
    if (/iphone duo/i.test(t))
      return "cluster:iphone-duo-dec10";
    if (/台当局称未获APEC|未获APEC邀请/i.test(t))
      return "cluster:taiwan-apec-dec10";
    if (/日本提出所谓.?拒止能力|拒止能力/i.test(t))
      return "cluster:japan-denial-capability-dec10";
    if (/王兴兴当选/i.test(t))
      return "cluster:wang-xingxing-zast-dec10";
    if (/兵工廠對皇家馬德里|arsenal vs real madrid/i.test(t))
      return "cluster:ars-rma-ucl-dec10";
    if (/巴塞隆納對曼城|barcelona vs man city/i.test(t))
      return "cluster:bar-mci-ucl-dec10";
    if (/曼聯對萊比錫|man utd vs rb leipzig/i.test(t))
      return "cluster:mun-rbl-uel-dec10";
    if (/佳宝食品|佳宝食品超级市场/i.test(t))
      return "cluster:kaibo-20off-dec10";
    if (/豆包向全国教师|豆包工作给教师/i.test(t))
      return "cluster:doubao-teachers-dec10";
    if (/DeepSeek被曝2月前提交IPO/i.test(t))
      return "cluster:deepseek-ipo-dec10";
    if (/阿斯頓維拉對巴黎聖日耳曼/i.test(t))
      return "cluster:avl-psg-ucl-dec10";
    if (/油价不作调整/i.test(t))
      return "cluster:china-fuel-hold-dec10";
    if (/高铁2分钟水下穿长江|崇太长江隧道/i.test(t))
      return "cluster:chongtai-tunnel-dec10";
    if (/外交部回应.?台当局|一个中国原则/i.test(t))
      return "cluster:taiwan-apec-dec10";
    if (/冷鋒|冷锋|^hko$|hk observatory|^weather$|^天氣$|天文台/i.test(t))
      return "cluster:hk-cold-front-dec9";
    if (/梁傑財|梁杰财|梁杰才|特朗普称梁杰财|旧金山市议会悼念梁杰财|宁艺卓ins为梁杰财|黄多多声援梁杰财|韩国网友称更该尊敬梁杰财|梁杰财案|马斯克第二次为梁杰才/i.test(t))
      return "cluster:nyc-chef-liang-dec9";
    if (/国台办：决不允许把台湾变成|国台办：沈伯洋|国防部回应解放军2027年攻台|2027年攻台/i.test(t))
      return "cluster:taiwan-tao-mnd-dec9";
    if (/卖导弹的小姐姐|海军战士为受伤观众抬轮椅看航展|台湾同胞“亲密接触”大国重器|中国航展观众齐唱/i.test(t))
      return "cluster:zhuhai-airshow-dec9";
    if (/字节内部全员信|字节宣布组织架构调整|字节办公椅|梁汝波兼任|梁汝波亲自抓AI|韩尚佑负责字节AI/i.test(t))
      return "cluster:bytedance-reorg-dec9";
    if (/马斯克称AI奇点|马斯克：AI奇点|马斯克谈AI奇点|马斯克坦言面对AI进展/i.test(t))
      return "cluster:musk-ai-singularity-dec9";
    if (/微软总裁称AI正在失控|微软称AI已出现隐瞒/i.test(t))
      return "cluster:msft-ai-control-dec9";
    if (/美财长怼记者：我们为什么要制裁中国/i.test(t))
      return "cluster:bessent-china-sanctions-dec9";
    if (/黄金饰品价格四年多首次转降/i.test(t))
      return "cluster:gold-jewelry-cpi-dec9";
    if (/苹果App Store崩了/i.test(t))
      return "cluster:appstore-outage-dec9";
    if (/长 者 咭|長者咭|乐悠咭|樂悠咭|长者咭计划|長者咭計劃/i.test(t))
      return "cluster:joyyou-elderly-card-dec7";
    if (/特朗普回应华人厨师|华人厨师|梁杰才|梁杰财|遇害华人厨师|苏醒为纽约遇害/i.test(t))
      return "cluster:nyc-chef-dec7";
    if (
      /中国航展|珠海航展|歼-?35a|歼35a|运油.?20|运油－20|沙特代表入场航展|女飞行员：有幸出生|能打敌人的飞机|40国军方代表齐聚珠海|实拍地面.?炸弹卡车|海军主力舰载机|中航工业轻型双模态|中国航展上的人民空军|中国航展三十年/i.test(
        t,
      )
    )
      return "cluster:zhuhai-airshow-dec7";
    if (/bitcoin|比特币|加密货币|炒币爆仓/i.test(t)) return "cluster:bitcoin-dec7";
    if (/小米18|卢伟冰|小米史上最强标准版|小米澎程n70/i.test(t))
      return "cluster:xiaomi-18-dec7";
    if (/奥迪中国|奥迪 电动化|奥迪中国裁员|奥迪中国被曝|奥迪中国销量/i.test(t))
      return "cluster:audi-china-layoff-dec7";
    if (/长鑫存储|hbm3e/i.test(t)) return "cluster:cxmt-hbm3e-dec7";
    if (/国家队.?入市|“国家队”入市/i.test(t))
      return "cluster:national-team-ashares-dec7";
    if (/贾跃亭|法拉第未来|ffai被通知退市/i.test(t))
      return "cluster:jia-yueting-ff-delist-dec7";
    if (/金正恩访华|朝鲜电视台回顾金正恩/i.test(t))
      return "cluster:kim-visit-recap-dec7";
    if (/^天氣$|^weather$|明天的天氣/i.test(t)) return "cluster:hk-weather-dec7";
    if (/^滙豐$|^hsbc$/i.test(t)) return "cluster:hsbc-dec7";
    if (/美股23小時|美股23小时|^美股$/i.test(t)) return "cluster:us-stocks-23h-dec7";
    if (/护学岗|中小学幼儿园100%/i.test(t)) return "cluster:school-police-posts-dec7";
    if (/给员工交社保|社保才是打工人|比亚迪100万员工/i.test(t))
      return "cluster:byd-social-security-dec7";
    if (
      /黄仁勋|黄仁勳|英伟达|nvidia|anthropic献金|snl恶搞黄仁勋|黄仁勋无犯罪|黄仁勳 指甲|英伟达 昇腾|英伟达配合出口/i.test(
        t,
      )
    )
      return "cluster:huang-nvidia-dec7";
    if (/特斯拉fsd|特斯拉FSD|华强北不敢动/i.test(t)) return "cluster:tesla-fsd-dec7";
    if (/内塔尼亚胡将下台|内塔尼亚胡/i.test(t)) return "cluster:netanyahu-dec7";
    if (/张世平被公诉/i.test(t)) return "cluster:zhang-shiping-dec7";
    if (/萍乡.*爆炸|烟花爆竹厂发生爆炸/i.test(t)) return "cluster:pingxiang-blast-dec7";
    if (/^感染$/i.test(t)) return "cluster:hk-flu-dec7";
    if (/热刺對兵工廠|熱刺對兵工廠|spurs vs arsenal/i.test(t))
      return "cluster:tot-ars-dec7";
    if (/欢乐满东华|歡樂滿東華/i.test(t)) return "cluster:tung-wah-gala-dec7";
    if (/^電梯$|^电梯$/i.test(t)) return "cluster:hk-elevator-dec7";
    if (/首尔市长来深圳/i.test(t)) return "cluster:seoul-mayor-sz-dec7";
    if (/iphone.?duo/i.test(t)) return "cluster:iphone-duo-dec7";
    if (/大g一年跌/i.test(t)) return "cluster:g-wagen-price-dec7";
    if (/三星2tb固态/i.test(t)) return "cluster:samsung-ssd-price-dec7";
    if (/字节腾讯等算力|国产算力/i.test(t)) return "cluster:domestic-compute-dec7";
    if (/人民日报三问线上售药|线上售药乱象/i.test(t))
      return "cluster:online-pharmacy-dec7";
    if (/女子辞职后发现怀孕/i.test(t)) return "cluster:pregnancy-resign-dec7";
    if (/中国驻沙特大使馆/i.test(t)) return "cluster:saudi-embassy-alert-dec7";
    if (/^a股$/i.test(t)) return "cluster:ashares-dec7";
    if (/^股票$/i.test(t)) return "cluster:hk-stocks-dec7";
    if (/曼聯對科芬特里城/i.test(t)) return "cluster:mun-cov-dec7";
    if (/雷霆對湖人|thunder vs lakers|卡鲁索关键失误/i.test(t))
      return "cluster:okc-lal-dec7";
    if (/蔡天凤|蔡天鳳|abby choi|鄺球|郭莎樂|蔡天鳳案|蔡天凤案/i.test(t))
      return "cluster:choi-tin-fung-dec4";
    if (
      /黄仁勋|黄仁勳|英伟达|nvidia|听证会.*黄|离职概率|无语表情包|压力大.*黄仁勋|可别说你压力大了看看黄仁勋|脱钩将失去中国市场|特朗普声援|美议员无视黄仁勋|美网民：好多议员连nvidia|黄仁勋又危了|逼黄仁勋|指鹿为马|黄仁勋事件|anthropic 黄仁勋|甲骨文暴跌/i.test(
        t,
      )
    )
      return "cluster:huang-hearing-dec4";
    if (/宁德|福鼎隧道|吉坑隧道|沈海高速|福建隧道/i.test(t))
      return "cluster:ningde-tunnel-dec5";
    if (/华人厨师|梁杰才|12岁少年踩断/i.test(t))
      return "cluster:nyc-chef-dec5";
    if (/腾讯向员工致歉|腾讯叫停token/i.test(t))
      return "cluster:tencent-token-dec5";
    if (/3岁男童|甲流去世|甲流病逝/i.test(t))
      return "cluster:hk-flu-child-dec5";
    if (/从党性入手|党性党风党纪/i.test(t))
      return "cluster:party-conduct-dec5";
    if (/霍启山/i.test(t)) return "cluster:stanley-ho-wedding-dec5";
    if (/全球首艘|6g卫星|力箭一号/i.test(t))
      return "cluster:china-tech-breakthroughs-dec5";
    if (/vogue|刘冲就/i.test(t)) return "cluster:vogue-editor-dec5";
    if (/^天氣$|^weather$|hong kong december temperature record|weather hk/i.test(t))
      return "cluster:hk-weather-dec5";
    if (/宪法日|誓言铮铮|良法善治|宪法宣誓/i.test(t))
      return "cluster:constitution-day-dec4";
    if (/降温可超20|气温大跳水|冷空气已经发货/i.test(t))
      return "cluster:cold-wave-dec4";
    if (/身份牌|超级买家/i.test(t)) return "cluster:china-identity-cards-dec4";
    if (
      /珠海航展|中国航展|南天门|歼-20|歼-10旱地|咱家飞机|咱家战机|航展筹备|国产隐形战机|运油-20|运油－20|新装备\+1|轻型双模态|ldmf|中国军人骑小摩托|歼-35a|歼35a|金乌|183舰|055型|海军三型主战舰艇|航母三件套|找航母神器|彩虹-7|珠海高栏港/i.test(
        t,
      )
    )
      return "cluster:zhuhai-airshow-dec4";
    if (/许家印|許家印/i.test(t)) return "cluster:hui-ka-yan-dec4";
    if (/生日.?組合|生日组合/i.test(t)) return "cluster:marksix-birthday-dec4";
    if (/林過雲|雨夜之徒/i.test(t)) return "cluster:rainy-night-film-dec4";
    if (/clockenflap/i.test(t)) return "cluster:clockenflap-dec4";
    if (/fsd|特斯拉中国官网辅助驾驶/i.test(t)) return "cluster:tesla-fsd-dec4";
    if (/闲鱼回应|卖个人闲置品要交税|官方回应卖个人闲置/i.test(t))
      return "cluster:xianyu-tax-dec4";
    if (/九阳.*腾讯阿里|九阳股份否认/i.test(t)) return "cluster:joyoung-rumour-dec4";
    if (/openai也融不到钱/i.test(t)) return "cluster:openai-funding-dec4";
    if (/马斯克要烧毁1000颗卫星|烧毁1000颗卫星/i.test(t))
      return "cluster:starlink-deorbit-dec4";
    if (/商务座有了/i.test(t)) return "cluster:rail-business-class-dec4";
    if (/a股调整原因/i.test(t)) return "cluster:ashares-friday-dec4";
    if (/黄金这是咋了/i.test(t)) return "cluster:gold-price-dec4";
    if (/俄.*核中心|俄核研究所/i.test(t)) return "cluster:russia-nuclear-accident-dec4";
    if (/欧洲人排队买中国热泵/i.test(t)) return "cluster:heatpump-export-dec4";
    if (/别克请2000万/i.test(t)) return "cluster:buick-mpv-dec4";
    if (/微信读书回应/i.test(t)) return "cluster:weixin-read-ban-dec4";
    if (/金融监管部门要求提前退保/i.test(t)) return "cluster:surrender-scam-dec4";
    if (/颜宁nature|颜宁Nature/i.test(t)) return "cluster:yan-ning-nature-dec4";
    if (/淘宝双12/i.test(t)) return "cluster:taobao-double12-dec4";
    if (/未来10年.*孩子/i.test(t)) return "cluster:edu-directions-dec4";
    if (/中小学幼儿园教师1577/i.test(t)) return "cluster:teacher-headcount-dec4";
    if (/轉數快|转数快/i.test(t)) return "cluster:fps-dec4";
    if (/收入.?中.?位.?數|收入中位数/i.test(t)) return "cluster:hk-median-income-dec4";
    if (/bitcoin|比特币|加密货币全网爆仓|加密货币暴跌|休眠17年比特币|马斯克称比特币|\bbtc\b/i.test(t))
      return "cluster:bitcoin-crash-dec3";
    if (/任正非感谢特朗普|任正非 特朗普/i.test(t))
      return "cluster:ren-trump-dec3";
    if (/那威/i.test(t)) return "cluster:nawei-obit-dec3";
    if (/张展硕|唐钱婷|世界泳联回应|于子迪获铜牌/i.test(t))
      return "cluster:short-course-worlds-dec3";
    if (/gta6.*涉台|gta6把台湾|《gta6》被曝涉台|gta6被曝涉台|rockstar games/i.test(t))
      return "cluster:gta6-taiwan-dec3";
    if (/义务教育年限|技工学校纳入高中/i.test(t))
      return "cluster:compulsory-education-dec3";
    if (/五险一金|六险一金|长护险/i.test(t)) return "cluster:gd-ltci-dec3";
    if (/日右翼去中国使馆|日右翼/i.test(t)) return "cluster:japan-embassy-dec3";
    if (
      /微信都适配了|微信已全面适配iphone duo|iphone\s*duo已全面适配微信|微信iphone\s*duo适配|iphone\s*duo微信适配|qq完成iphone\s*duo|苹果称iphone duo/i.test(
        t,
      )
    )
      return "cluster:wechat-iphone-duo-dec3";
    if (/黄仁勋|英伟达市值一夜蒸发|英伟达低价卖芯片能废华为/i.test(t))
      return "cluster:huang-hearing-dec2";
    if (/巴菲特|warren buffett|沃伦·巴菲特|華倫·巴菲特/.test(t))
      return "cluster:buffett-death-dec2";
    if (
      /华为超?6\.?1?万名?员工工资升一等|华为6万员工工资升一等|华为给9356名od|鸿蒙破局|余承东晒鸿蒙|鸿蒙终端设备突破|华为鸿蒙涨薪|鸿蒙生态|鸿蒙最新成绩单|一起见证鸿蒙生态|华为昇腾950|昇腾推理性价比|华为正式员工月薪/.test(
        t,
      )
    )
      return "cluster:huawei-harmony-bonus-dec2";
    if (/沈晓明/.test(t)) return "cluster:shen-xiaoming-dec2";
    if (/读懂中国/.test(t)) return "cluster:understanding-china-gz-dec2";
    if (
      /珠海航展|中国航展|机器狼群|航母.?三件套|俄罗斯勇士飞行|运-20|运—20|歼-11bs|空军战机珠海|运-20旁神秘|全球最轻大口径机枪|战斗机的硬核|九三阅兵中的神秘无人机|人民海军火力全开/.test(
        t,
      )
    )
      return "cluster:zhuhai-airshow-dec2";
    if (/轉數快|转数快|骇客|駭客/.test(t)) return "cluster:octopus-fps-dec2";
    if (
      /曝腾讯阿里字节转国产芯片|曝腾讯等转投国产芯片|腾讯一半英伟达预算转国产|国产算力.?芯片管制|deepseek交出国产芯片|deepseek昇腾推理|徐直军称昇腾|英伟达 摩尔线程/.test(
        t,
      )
    )
      return "cluster:domestic-chips-dec2";
    if (/比亚迪国内首款皮卡|方程豹鲨鱼/.test(t))
      return "cluster:byd-shark-pickup-dec2";
    if (/黄仁勋/.test(t)) return "cluster:huang-hearing-dec2";
    if (/中小学生每天一节体育课/.test(t)) return "cluster:daily-pe-class-dec2";
    if (/50亿.?诈骗.?金龙鱼|金龙鱼：坚决不认/.test(t))
      return "cluster:jinlongyu-fraud-dec2";
    if (/何小鹏称人形机器人/.test(t)) return "cluster:xpeng-robot-dec2";
    if (/广东推动延长婚假/.test(t)) return "cluster:gd-marriage-leave-dec2";
    if (/广州南沙/.test(t)) return "cluster:nansha-forum-dec2";
    if (/袁旭健|東張西望食環署/.test(t)) return "cluster:fehd-yuanyuxian-dec2";
    if (/熱帶.?氣旋|热带气旋/.test(t)) return "cluster:hk-tropical-cyclone-dec2";
    if (/补貼|補貼|^补贴$/.test(t)) return "cluster:hk-subsidy-dec2";
    if (
      /金正恩|朝方代表团|习近平举行仪式欢迎|习近平在京同金正恩|促成朝美领导人/.test(
        t,
      )
    )
      return "cluster:kim-state-visit-dec1";
    if (/中餐.?申遗|吃饭这么平常 为什么要申遗|中国人的三餐四季/.test(t))
      return "cluster:chinese-cuisine-ich-dec1";
    if (/南天门|珠海航展|中国航展|空军参加中国航展/.test(t))
      return "cluster:zhuhai-airshow-dec1";
    if (/朱德同志诞辰|纪念朱德/.test(t)) return "cluster:zhu-de-140-dec1";
    if (/深圳人为啥都在晒这张卡|apec深圳通/.test(t))
      return "cluster:sz-apec-tong-dec1";
    if (/叶寒冰/.test(t)) return "cluster:ye-hanbing-dec1";
    if (/字节半年收入/.test(t)) return "cluster:bytedance-revenue-dec1";
    if (/转转就5090|5090显卡回收/.test(t)) return "cluster:zhuanzhuan-5090-dec1";
    if (/英伟达芯片租赁|伯里称英伟达|白宫入股英伟达/.test(t))
      return "cluster:nvidia-chip-lease-dec1";
    if (/红果被约谈/.test(t)) return "cluster:hongguo-talk-dec1";
    if (/2027电脑数码国补/.test(t)) return "cluster:digital-subsidy-dec1";
    if (/卢伟冰称小米18|小米18/.test(t)) return "cluster:xiaomi-18-dec1";
    if (/中国稀土/.test(t)) return "cluster:rare-earth-dec1";
    if (/石破茂狠批高市/.test(t)) return "cluster:ishiba-takaichi-dec1";
    if (/蔡天鳳/.test(t)) return "cluster:choi-tin-fung-dec1";
    if (/食環署/.test(t)) return "cluster:fehd-dec1";
    if (/太和邨/.test(t)) return "cluster:tai-wo-estate-dec1";
    if (/華富邨/.test(t)) return "cluster:wah-fu-estate-dec1";
    if (/^孫東$/.test(t)) return "cluster:sun-dong-dec1";
    if (/^港元$|恒生指數|^藍籌股$|^蓝筹股$/.test(t)) return "cluster:hk-markets-dec1";
    if (/國際刑警大會/.test(t)) return "cluster:interpol-dec1";
    if (/密码学突发大地震/.test(t)) return "cluster:pq-crypto-dec1";
    if (/前三季度增速4\.6%/.test(t)) return "cluster:gdp-q3-dec1";
    if (/走路赚钱的App/.test(t)) return "cluster:walk-app-scam-dec1";
    if (/东部战区各部队举行士兵退役/.test(t))
      return "cluster:eastern-theater-veterans-dec1";
    if (/DeepSeek被曝招聘具身/.test(t)) return "cluster:deepseek-embodied-dec1";
    if (/腾讯被曝砍亏损业务买芯片/.test(t)) return "cluster:tencent-chips-dec1";
    if (/比亚迪方程豹/.test(t)) return "cluster:byd-fangchengbao-dec1";
    if (/国内金饰价格下跌/.test(t)) return "cluster:gold-dec1";
    if (/槟榔/.test(t)) return "cluster:betel-nut-ban-dec1";
    if (/12月的31℃/.test(t)) return "cluster:warm-winter-nov30";
    if (/牛池灣交通意外/.test(t)) return "cluster:ngau-chi-wan-crash-dec1";
    if (/网约車牌照/.test(t)) return "cluster:ridehail-licence-dec1";
    if (/租者置其屋/.test(t)) return "cluster:tps-dec1";
    if (/轉數快/.test(t)) return "cluster:fps-dec1";
    if (/^小米集团$/.test(t)) return "cluster:xiaomi-hk-dec1";
    if (/170万亿存款|居民真的有钱不愿花|居民有钱不愿花/.test(t))
      return "cluster:household-deposits-dec1";
    if (/赛力斯11月/.test(t)) return "cluster:seres-nov-sales-dec1";
    if (/^退休金$|^退休$/.test(t)) return "cluster:hk-pension-dec1";
    if (/A股为何集体下挫/.test(t)) return "cluster:ashares-slide-dec1";
    if (
      /神舟二十三|神23|神舟23|神二十三|巴基斯坦航天|巴航天员|巴铁航天|中国单次在轨|3名航天员|火流星|天宫土特产|神23从太空|神23返回|航天员返回地球/i.test(
        t,
      )
    )
      return "cluster:shenzhou-23-return-nov30";
    if (/金正恩将访华|金正恩/.test(t)) return "cluster:kim-visit-china-nov30";
    if (/蔣萬安|蒋万安|台灣九合一|九合一選舉/.test(t)) return "cluster:taiwan-9in1-nov30";
    if (/娜然|霍啟剛|霍启刚|霍啟山|霍启山|霍家三/.test(t)) return "cluster:fok-family-nov30";
    if (/股災|藍籌股|蓝筹股/.test(t)) return "cluster:hk-equities-nov30";
    if (/阿仙奴對曼城|arsenal vs man city|兵工廠對曼城/.test(t))
      return "cluster:ars-mci-nov30";
    if (/暖冬|前冬冷后冬暖|南方多省将达30度|坏回暖/.test(t)) return "cluster:warm-winter-nov30";
    if (/非物质文化遗产|保护好传承好/.test(t)) return "cluster:unesco-ich-nov30";
    if (/个税专项附加扣除/.test(t)) return "cluster:iit-deduction-nov30";
    if (/金价反弹|金饰克价/.test(t)) return "cluster:gold-nov30";
    if (/开机广告/.test(t)) return "cluster:tv-boot-ads-nov30";
    if (/青衣火警|青衣大火|青衣火燭/.test(t)) return "cluster:tsing-yi-fire-nov30";
    if (/广州国际车展|2026广州国际车展|雷军晒小米汽车广州/.test(t))
      return "cluster:gz-autoshow-nov30";
    if (/董明珠|魏建军|跳槽不是.?偷人|车企亏本走量|当魏建军面训斥|现场发火魏建军/i.test(t))
      return "cluster:dong-wei-gree-nov28";
    if (/歼-?35a|歼35a|珠海航展|中国航展陆军|六爷.?来了/i.test(t))
      return "cluster:zhuhai-airshow-j35-nov28";
    if (/澳门居民珠海养老/i.test(t)) return "cluster:mo-zhuhai-elderly-nov28";
    if (/普京打包粤菜|普京打包深圳|普京爱吃粤菜/i.test(t))
      return "cluster:putin-sz-cantonese-nov26";
    if (/apec结束深圳人/i.test(t)) return "cluster:sz-apec-factory-reset-nov28";
    if (/本周中国多领域捷报|神舟二十四|巴基斯坦航天/i.test(t))
      return "cluster:shenzhou-24-nov25";
    if (/iphone20pro|曝苹果器重/i.test(t)) return "cluster:iphone20pro-nov28";
    if (/金饰克价|金价真的大涨/i.test(t)) return "cluster:gold-nov28";
    if (/沈伯洋|台灣選舉|台北市長選舉|美国资助沈伯洋/i.test(t))
      return "cluster:taiwan-election-nov28";
    if (/馬刺對湖人|spurs vs lakers|湖人\s*马刺/i.test(t))
      return "cluster:sas-lal-nov28";
    if (/八达通|八達通/i.test(t)) return "cluster:octopus-nov28";
    if (/護照|遣返|护照漏页|将军澳|^passport$|大律師/i.test(t))
      return "cluster:hksar-passport-nov26";
    if (/广州车展|宋茜现身广州|东风日产nx7/i.test(t))
      return "cluster:gz-autoshow-nov28";
    if (/华为matex8/i.test(t)) return "cluster:huawei-matex8-nov28";
    if (/问界汽车发布整车一体l3/i.test(t)) return "cluster:wenjie-l3-nov28";
    if (/小鹏x9/i.test(t)) return "cluster:xpeng-x9-nov28";
    if (/梁靖崑/i.test(t)) return "cluster:liang-jingkun-nov28";
    if (/冯骥后ai时代/i.test(t)) return "cluster:fengji-ai-nov28";
    if (/国考公共科目/i.test(t)) return "cluster:guokao-nov28";
    if (/河湖安澜/i.test(t)) return "cluster:river-chief-nov28";
    if (/中纪委：决不让腐败/i.test(t)) return "cluster:ccdi-nov28";
    if (/彭文正/i.test(t)) return "cluster:peng-wenzheng-nov28";
    if (/日本可能发生大规模地震/i.test(t)) return "cluster:japan-quake-alert-nov28";
    if (/不是霸总就是重生|刷来刷去怎么还是这几张脸/i.test(t))
      return "cluster:ai-shortdrama-nov28";
    if (/于东来/i.test(t)) return "cluster:yu-donglai-sz-nov28";
    if (/超級市場|佳宝食品/i.test(t)) return "cluster:kaibo-supermarket-nov28";
    if (/非法集會|混合團體/i.test(t)) return "cluster:unlawful-assembly-nov28";
    if (/^chelsea$|車路士|諾丁漢森林/i.test(t)) return "cluster:chelsea-nffc-nov28";
    if (/拓荒者對勇士|trail blazers vs warriors/i.test(t))
      return "cluster:por-gsw-nov28";
    if (/^smartone$/i.test(t)) return "cluster:smartone-outage-nov28";
    if (/月球上盖房子|太阳窑炉在月球/i.test(t)) return "cluster:lunar-bricks-nov28";
    if (/开放是深圳|习近平在深圳的这四个比喻|深圳与生俱来的基因/i.test(t))
      return "cluster:xi-shenzhen-apec-nov26";
    if (/深圳给特朗普|特朗普念念不忘的帽子菜|帽子菜破案/i.test(t))
      return "cluster:trump-hat-dish-nov26";
    if (/APEC礼宾车/i.test(t)) return "cluster:apec-motorcade-nov26";
    if (/6G啥时候能用上|6G要来了|8省市能用上6G|新一代通信网建设实施方案/i.test(t))
      return "cluster:6g-plan-nov26";
    if (/潘國靈|潘国灵/i.test(t)) return "cluster:poon-kwok-ling-nov26";
    if (/宏福苑/i.test(t)) return "cluster:wang-fuk-court-anniv-nov26";
    if (/護照|遣返|护照漏页|将军澳/i.test(t)) return "cluster:hksar-passport-nov26";
    if (/蔡磊/i.test(t)) return "cluster:cai-lei-als-nov26";
    if (/医保上线新功能/i.test(t)) return "cluster:yibao-cloud-nov26";
    if (/立陶宛：希望台当局|民进党造势现场播放大陆爱国歌曲/i.test(t))
      return "cluster:cross-strait-nov26";
    if (/奧璇璧/i.test(t)) return "cluster:osullivan-hkjc-nov26";
    if (/梁文锋/i.test(t)) return "cluster:liang-wenfeng-deepseek-nov26";
    if (/神秘万吨大驱/i.test(t)) return "cluster:zhuhai-055-nov26";
    if (/遇事就举报/i.test(t)) return "cluster:pd-malicious-reports-nov26";
    if (/小学生只上半天学/i.test(t)) return "cluster:pd-half-day-school-nov26";
    if (/黃錦輝|黄锦辉/i.test(t)) return "cluster:wong-kam-fai-nov26";
    if (/黃永幟|黄永帜/i.test(t)) return "cluster:wong-wing-chi-nov26";
    if (/詹姆斯刷新最老三双|众球星谈詹姆斯三双/i.test(t)) return "cluster:lebron-td-nov26";
    if (/勇士對國王|warriors vs kings/i.test(t)) return "cluster:gsw-sac-nov26";
    if (/thanksgiving 2026|感恩节/i.test(t)) return "cluster:thanksgiving-2026";
    if (/陈吉宁|陳吉寧/i.test(t)) return "cluster:chen-jining-nov25";
    if (
      /神舟二十四|神舟24|神24发射|神24与空间站|巴基斯坦航天|巴基斯坦人齐唱|中国空间站第1次|中国人上太空从不足|中国航天.“神图”|神23神24航天员|巴航天官员|汤洪波母亲|神舟二十四号发射成功/i.test(
        t,
      )
    )
      return "cluster:shenzhou-24-nov25";
    if (/国台办回应|特朗普称不支持台独|高市早苗最新涉台|高市别在世界舞台/i.test(t))
      return "cluster:tao-takaichi-nov25";
    if (/一老一小|护卫银发与童心|警惕针对一老一小/i.test(t))
      return "cluster:old-young-care-nov25";
    if (/港怡醫院/i.test(t)) return "cluster:gleneagles-leak-nov25";
    if (/^水位$/i.test(t)) return "cluster:hk-water-level-nov25";
    if (/六合彩/i.test(t)) return "cluster:marksix-nov25";
    if (/欧冠|歐冠|champions league|阿仙奴對多蒙特|曼城對拿坡里|布魯日對利物浦|布鲁日對利物浦/i.test(t))
      return "cluster:ucl-nov25";
    if (/可口可乐不再标生产日期/i.test(t)) return "cluster:coke-date-nov25";
    if (/舒某某/i.test(t)) return "cluster:shu-extradition-nov25";
    if (/^黄金$|黄金历史上最大的几次暴跌/i.test(t)) return "cluster:gold-nov25";
    if (/港漂/i.test(t)) return "cluster:hk-gangpiao-nov25";
    if (/伊朗\s*婦女|伊朗婦女/i.test(t)) return "cluster:iran-women-nov25";
    if (/小米汽车利润/i.test(t)) return "cluster:xiaomi-auto-profit-nov25";
    if (/两年近30家机器人/i.test(t)) return "cluster:robot-startups-nov25";
    if (/个人养老金/i.test(t)) return "cluster:personal-pension-nov25";
    if (/马斯克说上海跳舞/i.test(t)) return "cluster:musk-shanghai-ai-nov25";
    if (/nio in 2026|蔚来创新科技日/i.test(t)) return "cluster:nio-in-2026-nov25";
    if (/德国外长震惊|从未见过这样的干预/i.test(t)) return "cluster:huang-nvidia-nov18";
    if (/^omart$|omart megabox|omart hk/i.test(t)) return "cluster:omart-megabox-nov22";
    if (/寶勒巷|尖沙咀車禍|尖沙咀宝勒巷/i.test(t)) return "cluster:bowrington-crash-nov22";
    if (/利物浦對曼聯|曼聯對利物浦|馬泰斯·德里赫特|liverpool vs man|matthijs de ligt/i.test(t))
      return "cluster:liv-mun-nov22";
    if (/陳健波|陈健波/i.test(t)) return "cluster:chan-kin-por-ha-nov23";
    if (/小一自行分配學位|自行分配學位|小一派位/i.test(t)) return "cluster:poa-discretionary-nov23";
    if (/张雪回应给外卖员做电摩|张雪称外卖电摩|张雪计划推出外卖骑手电摩|张雪将推外卖骑手电摩/i.test(t))
      return "cluster:zhangxue-emoto-zhuhai-nov22";
    if (/小鹏ngp率先开放欧洲|小鹏汇天a868|a868飞行汽车/i.test(t))
      return "cluster:xpeng-ngp-a868-nov23";
    if (/三个时间坐标 读懂apec|特朗普深圳行照片14张|日本网友对比石破茂与高市apec/i.test(t))
      return "cluster:sz-apec-nov19";
    if (/某部委机关干部因犯间谍罪|某部委员工与间谍合作泄密/i.test(t))
      return "cluster:spy-death-sentence-nov23";
    if (/129万一支抗癌药进医保|原价129万一针的药/i.test(t)) return "cluster:cart-yibao-nov22";
    if (/上交所、深交所、北交所打出重磅组合拳|上交所推动修订科创板做市规则|A股迎来三大利好|^a股$/i.test(t))
      return "cluster:exchange-combo-nov22";
    if (/余承东回应问界m7|余承东官宣问界新m7|问界新m8大规模交付|华为mate90air/i.test(t))
      return "cluster:huawei-wenjie-nov23";
    if (/金银价格双双上涨|华尔街：黄金已跌入超卖区域/i.test(t)) return "cluster:gold-silver-nov21";
    if (/用魔力擦洗碗的人天塌了/i.test(t)) return "cluster:sz-magic-eraser-nov23";
    if (/幼儿园要招2岁孩子了/i.test(t)) return "cluster:toddler-kindergarten-nov23";
    if (/石破茂就中日关系再批高市早苗/i.test(t)) return "cluster:takaichi-apec-nov21";
    if (/特朗普：美股下跌100%怪民主党|特朗普对菲开条件/i.test(t))
      return "cluster:trump-markets-ph-nov23";
    if (/赖清德沈伯洋穿日本祭祀服/i.test(t)) return "cluster:lai-shen-nov23";
    if (/首次！055大驱向公众开放/i.test(t)) return "cluster:zhuhai-airshow-055-nov23";
    if (/陶哲轩称没从ai证明中学到数学|黎曼猜想/i.test(t)) return "cluster:riemann-ai-nov21";
    if (/fsdv15|特斯拉fsdv15|特斯拉在美推出fsd/i.test(t)) return "cluster:tesla-fsd-nov22";
    if (/贝森特要求英伟达说明合规文化/i.test(t)) return "cluster:nvidia-bessent-nov23";
    if (/claude lean|25万页ai黎曼|机构认证：claude证明|邓煜谈ai证明黎曼|邓煜回应ai证明黎曼|ai证明黎曼猜想传闻/i.test(t))
      return "cluster:riemann-ai-nov21";
    if (/特朗普回应深圳乘车|特朗普深圳不拉窗帘/i.test(t))
      return "cluster:trump-sz-curtains-nov22";
    if (/为推动亚太合作行稳致远|apec“中国年”留下这些珍贵瞬间/i.test(t))
      return "cluster:sz-apec-nov19";
    if (/金价跌势凌厉|金饰克价年内大跌|金价连跌想买想卖|国际金价为何持续下跌/i.test(t))
      return "cluster:gold-silver-nov21";
    if (/方力申/i.test(t)) return "cluster:alex-fong-swim-nov22";
    if (/華倫·巴菲特|^巴菲特$/i.test(t)) return "cluster:buffett-donate-nov17";
    if (/羽绒服生意变天了|羽绒服越来越像时装|399元和3万元羽绒服/i.test(t))
      return "cluster:down-jacket-nov22";
    if (/习近平总书记广东行/i.test(t)) return "cluster:xi-guangdong-nov22";
    if (/菲律宾总统涉华/i.test(t)) return "cluster:ph-president-china-nov22";
    if (/特斯拉在美推出fsd/i.test(t)) return "cluster:tesla-fsd-nov22";
    if (/英伟达被曝会计/i.test(t)) return "cluster:nvidia-accounting-nov22";
    if (/原价129万一针的药/i.test(t)) return "cluster:cart-yibao-nov22";
    if (/中方回应美拟禁止中国企业获取美号码/i.test(t))
      return "cluster:us-phone-ban-nov22";
    if (/宇树机器人打了6分钟/i.test(t)) return "cluster:unitree-boxing-nov22";
    if (/墨西哥总统迷上八段锦/i.test(t)) return "cluster:sz-apec-nov19";
    if (/从琼崖烽火到开放自贸港/i.test(t)) return "cluster:hainan-ftp-nov22";
    if (/深圳高清卫星影像/i.test(t)) return "cluster:sz-satellite-nov22";
    if (/假deepseek网站/i.test(t)) return "cluster:fake-deepseek-nov22";
    if (/神舟二十四号|神二十四|神24发射/i.test(t)) return "cluster:shenzhou-24-nov22";
    if (/日媒逐帧解析特朗普无视高市/i.test(t)) return "cluster:takaichi-apec-nov21";
    if (/特朗普：将与伊朗达成|特朗普施压停战泽连斯基/i.test(t))
      return "cluster:trump-iran-ukraine-nov22";
    if (/央视揭秘网络女主播/i.test(t)) return "cluster:cctv-livestream-nov22";
    if (/看看人家深圳|特朗普说看看深圳|特朗普说深圳干净整洁|特朗普称赞深圳|深圳人又开始原装出街/i.test(t))
      return "cluster:trump-praises-sz-nov21";
    if (/黎曼猜想|riemann hypothesis|ai疑证明黎曼|ai证明黎曼|陶哲轩回应ai证明/i.test(t))
      return "cluster:riemann-ai-nov21";
    if (/anthropic/i.test(t)) return "cluster:anthropic-ipo-nov21";
    if (/寒冷天氣警告|降雨、暴雪、大风|新一轮冷空气/i.test(t))
      return "cluster:hk-cold-weather-nov21";
    if (/金价银价大跳水|黄金跌到7字头|金价下跌花同样的钱|金市风险|菜百金条/i.test(t))
      return "cluster:gold-silver-nov21";
    if (/华尔街上演|美股崩跌|纳指今年涨幅|美股 ai泡沫|美股ai股遭抛售|英伟达市值掉了|大空头.*英伟达|英伟达遭sec|但斌称纳指/i.test(t))
      return "cluster:us-ai-stocks-nov21";
    if (/特朗普称不支持.“台独”|特朗普称不支持“台独”/i.test(t))
      return "cluster:trump-taiwan-nov21";
    if (/澳門賽車2026|macau grand prix/i.test(t)) return "cluster:macau-gp-nov21";
    if (/不允许美企海外建数据中心/i.test(t)) return "cluster:trump-datacenter-nov21";
    if (/高市搭讪特朗普|高市早苗拍特朗普|日网民吐槽高市/i.test(t))
      return "cluster:takaichi-apec-nov21";
    if (/腾讯姚顺雨|混元任何问题/i.test(t)) return "cluster:tencent-hunyuan-nov21";
    if (/比亚迪折叠方向盘/i.test(t)) return "cluster:byd-yoke-nov21";
    if (/问界m9车主开辅助驾驶熟睡|余承东纠正l3|余承东称l3|余承东称现在l2|余承东称现在还是l2|享界v8/i.test(t))
      return "cluster:huawei-l3-sleep-nov21";
    if (/像大鹏一样展翅高飞|多国领导人感谢中国|apec欢迎晚宴大厨|特朗普：中俄美元首会晤|特朗普涉中俄美最新表态/i.test(t))
      return "cluster:sz-apec-nov19";
    if (/世界首个、蝉联榜首|多领域捷报频传/i.test(t))
      return "cluster:sz-supercomputer-nov17";
    if (/袁记云饺|中国最大饺子店要上市/i.test(t)) return "cluster:yuanji-hkipo-nov21";
    if (/gta\s*6|gta6|《gta 6》/i.test(t)) return "cluster:gta6-launch-nov19";
    if (/張德康|张德康/i.test(t)) return "cluster:cuhk-cheung-tak-hong-nov19";
    if (/mate90air|mate 90 air|华为最薄mate|华为将发布新款轻薄|华为mate90air|90air或刷新|何刚官宣两款超薄|华为将发布首款超薄智能手表|watchair|watch air|数码闲聊站称华为watch|数码闲聊站曝华为mate90/i.test(t))
      return "cluster:huawei-mate90-air-nov19";
    if (/deepseek算力|deepseek适配华为cann/i.test(t))
      return "cluster:deepseek-compute-nov19";
    if (/格力电器成被执行人|格力业绩下滑/i.test(t))
      return "cluster:gree-zhuhai-nov19";
    if (/微软6万员工|自愿离职资格/i.test(t))
      return "cluster:msft-vsp-nov19";
    if (/mega召回|宁德曾建议大事化小/i.test(t))
      return "cluster:nio-mega-recall-nov19";
    if (/英伟达承诺12月加薪/i.test(t))
      return "cluster:nvidia-raise-nov19";
    if (/马斯克现身特朗普车队|马斯克已到深圳/i.test(t))
      return "cluster:musk-sz-apec-nov19";
    if (/领克07gt/i.test(t)) return "cluster:lynxk-07gt-nov19";
    if (/微信及wechat月活|微信比qq多/i.test(t)) return "cluster:wechat-mau-nov19";
    if (/雷军称真正挣钱的ai|雷军在深圳回答/i.test(t)) return "cluster:leijun-sz-apec-nov19";
    if (/芦玉菲/i.test(t)) return "cluster:lu-yufei-pension-nov19";
    if (/豆包画13个鸡蛋|豆包画不对13个鸡蛋|豆包工作日活/i.test(t))
      return "cluster:doubao-eggs-nov19";
    if (/apec机器人咖啡师|apec会议礼宾车|apec礼宾车|外交跑腿天团/i.test(t))
      return "cluster:sz-apec-nov19";
    if (/apec|亚太经合|与时偕行|共创亚太|习近平主持apec|中俄美元首|普京沿红毯|普京笔不离手|特朗普谈欢迎仪式|特朗普和普京握手|特朗普晚宴后回酒店|白宫发布特朗普访华|特朗普在车内|特朗普感激中国|特朗普普京等步入会场|特朗普在车内向民众挥手|外媒记者点赞深圳|从一枚车厘子读懂亚太|世纪晚宴菜单|apec欢迎晚宴|集体合影前外宾|全世界都在等中俄美|围观特朗普不耽误深圳|希望我的祖国也能有一个深圳|习近平主席引航亚太|俄美运输机|到访深圳的在任美总统|卡尼抵达深圳|苏林抵达深圳|智利总统.*深圳|智利总统夫人|王兴兴.*apec|apec现场王兴兴|王兴兴低调进入|雷军董明珠王传福李彦宏|华强北生意|华强北什么都能买到|俄记者惊叹深圳华强北|用24小时 看深圳的apec|打工者的拖鞋梳子|还得是深圳|中国办会 为什么连颜色|深圳apec主持人|数说apec|特朗普宣布将访华|元首外交|深圳时间|会见韩国总统李在明|李在明与夫人|李在明夫妇|凌晨接机|中国排面|特朗普将于18日晚抵达深圳|特朗普说去中国|普京抵华|伊尔96|文莱领导人|泰国总理阿努廷|马来西亚总理向三军|董明珠APEC|APEC晚宴|香蜜公园|红旗车全流程|亚太共同体|亚太新机遇|世界湾区经济合作联盟|雷军晒深圳|雷军APEC|王传福王兴雷军/i.test(t))
      return "cluster:sz-apec-nov19";
    if (/黄仁勋|英伟达明确排除|英伟达员工吐槽|愿回归英伟达|黄仁勋辞职后首次发声/i.test(t))
      return "cluster:huang-nvidia-nov18";
    if (/robert pattinson|蝙蝠侠转行当007|james bond|007/i.test(t))
      return "cluster:pattinson-bond-nov17";
    if (/gpt6\.2|openai发布gpt6/i.test(t))
      return "cluster:gpt62-astra-nov18";
    if (/deepseek限额|deepseek用户呼吁取消7天/i.test(t))
      return "cluster:deepseek-limit-nov18";
    if (/蔚来高管回应爸爸我爱你/i.test(t))
      return "cluster:nio-lightshow-nov18";
    if (/供应商快被车企拖死/i.test(t))
      return "cluster:auto-suppliers-nov18";
    if (/41人没症状被ai查出早期肠癌/i.test(t))
      return "cluster:ai-colon-cancer-nov18";
    if (/金价一直下跌|^黄金$/i.test(t))
      return "cluster:gold-price-nov18";
    if (/巴菲特宣布捐赠|沃伦·巴菲特|^巴菲特$/i.test(t))
      return "cluster:buffett-donate-nov17";
    if (/小米辟谣汽车召回|徐洁云辟谣小米汽车召回/i.test(t))
      return "cluster:xiaomi-recall-sms-nov17";
    if (/中国超算再夺世界第一|灵晟/i.test(t))
      return "cluster:sz-supercomputer-nov17";
    if (/字节只差一个聊天软件/i.test(t))
      return "cluster:bytedance-chat-nov17";
    if (/李飞飞正式加入amd|李飞飞出任amd/i.test(t))
      return "cluster:feifei-amd-nov17";
    if (/英伟达发布rubin|英伟达推出高性能计算新平台/i.test(t))
      return "cluster:nvidia-rubin-nov17";
    if (/首饰金价格跌破|水贝商户|现货黄金回落/i.test(t))
      return "cluster:gold-price";
    if (/科创50指数涨超3%|芯片产业链反弹|a股芯片产业链/i.test(t))
      return "cluster:ashares-chips-nov17";
    if (/10月货物进出口同比增长/i.test(t))
      return "cluster:cn-trade-oct-nov17";
    if (/九部门：加强废旧动力电池|废旧动力电池回收/i.test(t))
      return "cluster:nev-battery-recycle-nov17";
    if (/360集团副总裁卜思南/i.test(t))
      return "cluster:360-businan-nov17";
    if (/超4500亿.“国家队”|国家队.*资金扫货a股/i.test(t))
      return "cluster:national-team-ashares-nov17";
    if (/yoasobi 香港演唱會|yoasobi 演唱會/i.test(t))
      return "cluster:yoasobi-hk-nov17";
    if (/大家\s*樂|^大家樂$/i.test(t))
      return "cluster:cafedecoral-nov17";
    if (/^將軍澳$/i.test(t)) return "cluster:tko-nov17";
    if (/^胆固醇$/i.test(t)) return "cluster:cholesterol-nov17";
    if (/伊隆·馬斯克/i.test(t)) return "cluster:musk-hk-nov17";
    if (/張家輝演唱會|張家輝大娛樂騷/i.test(t))
      return "cluster:nickcheung-concert-nov17";
    if (/周润发组团跑山|乐施毅行者/i.test(t))
      return "cluster:chow-yunfat-trailwalker-nov17";
    if (/美国发布ai芯片远程访问|ai芯片1200万tpp|ai芯片新规拖累/i.test(t))
      return "cluster:us-ai-chip-rule-nov17";
    if (/17家车企被点名查账/i.test(t))
      return "cluster:auto-audit-nov17";
    if (/中核集团原总经理顾军/i.test(t))
      return "cluster:gujun-cnecc-nov17";
    if (/段永平减持英伟达/i.test(t))
      return "cluster:duan-nvidia-nov17";
    if (/黄仁勋x账号删除ceo|奥尔特曼谈黄仁勋离职/i.test(t))
      return "cluster:nvidia-huang-resign-nov13";
    if (/华为门店曝星芒|华为门店称星芒|华为osta|osta星芒/i.test(t))
      return "cluster:huawei-osta-nov12";
    if (/苹果2027年或推出18款|苹果2027年新品前瞻|苹果2027年计划发布/i.test(t))
      return "cluster:apple-6iphone-2027-nov16";
    if (/iphone20pro四微曲/i.test(t))
      return "cluster:iphone20-pro-nov12";
    if (/深圳一机器人6s店|脑控抓娃娃/i.test(t))
      return "cluster:sz-bci-claw-nov17";
    if (/ai漫剧看多了觉得真人变丑/i.test(t))
      return "cluster:ai-manhua";
    if (/习近平将同普京特朗普在深圳会晤|中俄美元首会晤将在深圳举行|习近平的深圳情缘/i.test(t))
      return "cluster:xi-putin-trump-sz-nov16";
    if (/世界目光聚焦中国/i.test(t)) return "cluster:sz-apec-nov14";
    if (/苹果2027年计划发布|6款iphone/i.test(t)) return "cluster:apple-6iphone-2027-nov16";
    if (/iphoneduo2|iphone duo/i.test(t)) return "cluster:iphone-duo2-nov16";
    if (/苹果首款智能眼镜/i.test(t)) return "cluster:apple-glasses-nov16";
    if (/美财长施压英伟达|黄仁勋考虑重返|李国庆说黄仁勋|曝黄仁勋亲自为英伟达|英伟达五千亿美元循环贷/i.test(t))
      return "cluster:nvidia-huang-resign-nov13";
    if (/西班牙對英格蘭|spain vs england|西班牙2比3英格兰|英格蘭對西班牙/i.test(t))
      return "cluster:esp-eng-nov16";
    if (/new world development|新世界供股|新世界股價/i.test(t)) return "cluster:nwd-halt-nov13";
    if (/水贝商户|现货黄金回落/i.test(t)) return "cluster:gold-price";
    if (/国产芯片融资/i.test(t)) return "cluster:cn-chip-financing-nov16";
    if (/居家机器人/i.test(t)) return "cluster:home-robot-nov16";
    if (/空气凤梨|深圳湾海关/i.test(t)) return "cluster:sz-air-plant-nov16";
    if (/美火箭升空10分钟|美火箭未能将亚马逊卫星/i.test(t)) return "cluster:vulcan-amazon-nov16";
    if (/鸿蒙装机量/i.test(t)) return "cluster:harmonyos-100m-nov16";
    if (/创投资本撤离具身智能|回流半导体/i.test(t)) return "cluster:vc-embodied-ai-nov16";
    if (/南北方大片地区气温将创新低/i.test(t)) return "cluster:china-cold-nov16";
    if (/^a股$|创业板指再创新低/i.test(t)) return "cluster:ashares-nov16";
    if (/在深圳解锁最酷黑科技/i.test(t)) return "cluster:sz-black-tech-nov16";
    if (/新闻主播|新聞主播/i.test(t)) return "cluster:hk-news-anchor-nov16";
    if (/^貧窮$|^贫穷$/i.test(t)) return "cluster:hk-poverty-nov16";
    if (/肌少症/i.test(t)) return "cluster:sarcopenia-nov16";
    if (/^折扣$/i.test(t)) return "cluster:hk-senior-day";
    if (/blg庆功宴|业内谈blg夺冠/i.test(t)) return "cluster:blg-s16-nov15";
    if (/因outlook故障受伤|因微软故障受伤/i.test(t)) return "cluster:ms-outlook-outage-nov13";
    if (/blg夺冠|blg捧杯|blg一穿四|s16总决赛|s16全球总决赛|中国战队时隔5年|bin成为lpl|bin 世一上|bin夺冠后哭了|bin熬过所有非议|knight s16|knight夺冠|on：24年失败|神bin天降|blg是不是史上|若blg未夺冠雷鸟|雷鸟这双眼睛|blg夺冠刷屏|blg夺冠 b站|blg夺冠b站|blg夺冠tim|viper炸弹人|bin 赛后采访|lol 世界賽 2026|^blg$|中国战队blg|英雄联盟》将全面升级|ruler回应blg|jackeylove谈blg|央视新闻祝贺blg|jdg决赛后发文|暖阳夺冠发文|冠军皮肤/i.test(t))
      return "cluster:blg-s16-nov15";
    if (/马斯克回应spacex|spacex首次实现筷子|星舰超重型助推器/i.test(t))
      return "cluster:spacex-chopsticks-nov15";
    if (/暴雨\s*警告|暴雨警告/i.test(t)) return "cluster:hk-rain-warning-nov15";
    if (/长者日|長者日/i.test(t)) return "cluster:hk-senior-day";
    if (/港珠澳大橋馬拉松|港珠澳半馬/i.test(t)) return "cluster:hzmb-marathon-nov15";
    if (/維港泳/i.test(t)) return "cluster:harbour-swim-nov15";
    if (/央视曝光假牛肉/i.test(t)) return "cluster:fake-beef-nov15";
    if (/常州造全球最大无人货运飞机|国产纯电商用飞机/i.test(t))
      return "cluster:cargo-plane-nov15";
    if (/葡萄牙對丹麥|portugal vs denmark|葡萄牙1比4|后c罗时代首战/i.test(t))
      return "cluster:por-den-nov15";
    if (/北京天津等9省区市有浓雾|多地强浓雾/i.test(t)) return "cluster:fog-warning-nov15";
    if (/20克金镯子/i.test(t)) return "cluster:gold-price";
    if (/deepseek崩了|deepseek服务不可用|^deepseek$|deepseek开放|deepseek api|deepseek五大接口|deepseek开源聊天/i.test(t))
      return "cluster:deepseek-nov15";
    if (/boss直聘|拒请咖啡/i.test(t)) return "cluster:boss-coffee-nov15";
    if (/华为嫡系超聚变/i.test(t)) return "cluster:xfusion-ipo-nov15";
    if (/华为小米中低端机运存/i.test(t)) return "cluster:hw-mi-ram-nov15";
    if (/金钟奖|金鐘獎/i.test(t)) return "cluster:golden-bell-nov15";
    if (/啟欣苑/i.test(t)) return "cluster:kai-yan-court-nov15";
    if (/巴基斯坦等17国/i.test(t)) return "cluster:gaza-17nations-nov15";
    if (/本周多领域硬核成果/i.test(t)) return "cluster:hardcore-achievements-nov15";
    if (/人民日报三问希望小学/i.test(t)) return "cluster:xingping-school-nov15";
    if (/多部门暗访组调查/i.test(t)) return "cluster:fire-inspection-nov15";
    if (/国足张玉宁|国足2比0/i.test(t)) return "cluster:cft-nov15";
    if (/日本對巴西|巴西對日本/i.test(t)) return "cluster:jpn-bra-friendly-nov15";
    if (/outlook|微软.*宕机|microsoft outage|微软多项服务宕机|微软copilot|outlook 死機|outlook死機|微软道歉|传真机时代|金融圈退回/i.test(t))
      return "cluster:ms-outlook-outage-nov13";
    if (/黄仁勋辞职|黃仁勳辭職|黄仁勋卸任|黄仁勋一走|黄仁勋离场|黄仁勋离职|临时女CEO|临时CEO|英伟达市值蒸发|黄仁勋将失去|nvidia 股價|辉达股价|輝達股價|英伟达临时CEO|黄仁勋4万美元|接替黄仁勋|黄仁勋离职后硅谷|未归属股权|王腾谈黄仁勋|英伟达创18|英伟达女员工|英伟达被微软|英伟达超97|黄仁勋留下|黄仁勋首次全中文|对英伟达亮匕首|最后几小时内幕|英伟达创18个月|加速国产算力落地|英伟达的中枢瘫了|英伟达离职员工|考验英伟达ai增长|ai项目融资真空/i.test(t))
      return "cluster:nvidia-huang-resign-nov13";
    if (/推动构建亚太共同体|一组数据读懂apec|深圳盛装喜迎亚太|亚太宾朋|apec“中国年|apec中国年|在深圳科技触手可及|\bapec\b|亚太合作之道|4分钟读懂apec|习近平主席妙论亚太/i.test(t))
      return "cluster:sz-apec-nov14";
    if (/全美航班|美国所有航班暂停|911后第二次全美|空管系统故障|地面停飞|美国发生了一件不该发生|\bfaa\b|美國停飛|美高官回应全美停飞|美全国范围实施地面停飞|特朗普说空管|欧航空安全组织|停飞赴美航班/i.test(t))
      return "cluster:faa-ground-stop-nov14";
    if (/阿根廷對烏拉圭|argentina vs uruguay/i.test(t))
      return "cluster:arg-uru-nov14";
    if (/weather tomorrow|^天氣$|^weather$|驟雨|明天的天氣|香港天氣/i.test(t))
      return "cluster:hk-weather-nov14";
    if (/王晶回应|麻将女王/i.test(t)) return "cluster:mahjong-queen-nov14";
    if (/华强北爆款|销量飙涨150/i.test(t)) return "cluster:huaqiangbei-ai-nov14";
    if (/deepseek开放全家桶/i.test(t)) return "cluster:deepseek-api-nov14";
    if (/spacex星舰|星舰第15/i.test(t)) return "cluster:starship-15-nov14";
    if (/openai解散机器人/i.test(t)) return "cluster:openai-robots-nov14";
    if (/遇到这4种电话|700号段|号码保护服务/i.test(t)) return "cluster:miit-700-nov14";
    if (/铁路部门通报外籍旅客高铁吸烟/i.test(t)) return "cluster:12306-smoking-nov14";
    if (/凝心聚力铸伟业|这场大会释放的重要信号|共襄中华民族|实现孙中山/i.test(t))
      return "cluster:sun-yat-sen-160-nov12";
    if (/在深圳科技触手可及/i.test(t)) return "cluster:sz-apec-nov12";
    if (/^新世界$|新世界停牌/i.test(t)) return "cluster:nwd-halt-nov13";
    if (/收入中位數|收入 中 位 數/i.test(t)) return "cluster:hk-median-income-nov13";
    if (/black friday|黑色星期五/i.test(t)) return "cluster:black-friday-nov13";
    if (/hkexpress|hk express|hong kong express/i.test(t)) return "cluster:hkexpress-nov13";
    if (/驟雨/i.test(t)) return "cluster:hk-weather-nov9";
    if (/周生生/i.test(t)) return "cluster:chowsangsang-nov13";
    if (/董明珠|格力技校/i.test(t)) return "cluster:gree-zhuhai-school-nov13";
    if (/黄正利/i.test(t)) return "cluster:hwang-jung-lee-nov13";
    if (/汪明荃/i.test(t)) return "cluster:liza-wang-foshan-nov13";
    if (/金价再迎暴跌|^金价$/i.test(t)) return "cluster:gold-price";
    if (/matex8|mate x8/i.test(t)) return "cluster:huawei-mate-x8-nov12";
    if (/流感毒株/i.test(t)) return "cluster:flu-strain-nov13";
    if (/控烟不能总让乘客忍着/i.test(t)) return "cluster:12306-smoking-nov12";
    if (/台湾青年：我们的身份证/i.test(t)) return "cluster:taiwan-id-province-nov13";
    if (/刘欢/i.test(t)) return "cluster:liu-huan-obit-nov13";
    if (/英格兰對克羅埃西亞|england vs croatia|歐國聯|nations league/i.test(t))
      return "cluster:england-croatia-nl-nov13";
    if (/容祖兒演唱會|容祖儿演唱会/i.test(t)) return "cluster:joey-yung-concert-nov10";
    if (/alice huang|kimberly powell|黄仁勋婚外情|中方回应黄仁勋|黄仁勋承认出轨|黄仁勋出轨|我对妻子不忠|41年爱妻|黄仁勋曾称穿的都是妻子|出轨对象|出轨马斯克|黄仁勋闭门会/i.test(t))
      return "cluster:jensen-huang-affair-nov10";
    if (/孙中山/i.test(t)) return "cluster:sun-yat-sen-160-nov12";
    if (/\bapec\b|深圳准备好了/i.test(t)) return "cluster:sz-apec-nov12";
    if (/^油价$|油价今晚/i.test(t)) return "cluster:cn-fuel-nov12";
    if (/霍启刚|霍啟剛|郭晶晶/i.test(t)) return "cluster:fok-guo-14th-nov12";
    if (/霍啟山|霍启山|^娜然$|娜然 霍|霍启山娜然/i.test(t))
      return "cluster:fok-naran-wedding-nov12";
    if (/李彦宏|百度世界2026/i.test(t)) return "cluster:baidu-world-nov12";
    if (/比亚迪.*轮辋|轮辋装反|大唐轮辋/i.test(t)) return "cluster:byd-rim-nov12";
    if (/claude.*封号/i.test(t)) return "cluster:claude-ban-nov12";
    if (/iphone20pro|iphone 20 pro/i.test(t)) return "cluster:iphone20-pro-nov12";
    if (/星芒|osta/i.test(t)) return "cluster:huawei-osta-nov12";
    if (/mate x8/i.test(t)) return "cluster:huawei-mate-x8-nov12";
    if (/奔驰.*中国|100%为中国|邓承浩|在中国车要大得惊人/i.test(t))
      return "cluster:benz-china-nov12";
    if (/冷鋒|cold front/i.test(t)) return "cluster:hk-cold-front-nov12";
    if (/anthropic/i.test(t)) return "cluster:anthropic-amd-nov12";
    if (/赵丽颖/i.test(t)) return "cluster:zhaoliying-hongguo-nov12";
    if (/山姆.*羽绒服|羽绒服断货/i.test(t)) return "cluster:sams-down-nov12";
    if (/大美|高迪/i.test(t)) return "cluster:damei-gaodi-nov12";
    if (/后会友期/i.test(t)) return "cluster:houhuiyouqi-nov12";
    if (/nba\s*直播/i.test(t)) return "cluster:nba-live-nov12";
    if (/bigbang/i.test(t)) return "cluster:bigbang-hk-nov12";
    if (/机械臂分拣/i.test(t)) return "cluster:robot-arm-nov12";
    if (/domestic helper visa/i.test(t)) return "cluster:hk-fdh-visa-nov12";
    if (/居者有其屋/i.test(t)) return "cluster:hos-nov12";
    if (/小学生只上半天学/i.test(t)) return "cluster:half-day-primary-nov12";
    if (/700号段/i.test(t)) return "cluster:miit-700-nov12";
    if (/gemini decisions/i.test(t)) return "cluster:gemini-decisions-nov12";
    if (/台积电十月营收/i.test(t)) return "cluster:tsmc-oct-nov12";
    if (/脑机接口产品卖爆/i.test(t)) return "cluster:bci-sales-nov12";
    if (/高市预设开战|高市早苗/i.test(t)) return "cluster:takaichi-nov12";
    if (/12306回应外籍游客/i.test(t)) return "cluster:12306-smoking-nov12";
    if (/黄金价格下跌|^黄金$/i.test(t)) return "cluster:gold-price";
    if (/77万亿存款/i.test(t)) return "cluster:deposits-77tn-nov12";
    if (/刚提车就降价|理想回应背刺/i.test(t)) return "cluster:li-auto-price-nov12";
    if (/车辆召回谣言/i.test(t)) return "cluster:recall-rumour-nov12";
    if (/现代人为什么越来越不敢接电话/i.test(t)) return "cluster:cn-phone-scam-nov12";
    if (/决不能让一个梗毁掉/i.test(t)) return "cluster:jiahao-meme-nov12";
    if (/双十一战绩/i.test(t)) return "cluster:double11-results-nov12";
    if (/电脑双十一没降价/i.test(t)) return "cluster:pc-rental-d11-nov12";
    if (/黄仁勋退出两场|谁能接管英伟达|英伟达除黄仁勋|英伟达接班人|失去黄仁勋英伟达|英伟达市值一夜蒸发|英伟达内部调查/i.test(t))
      return "cluster:nvidia-succession-nov10";
    if (/^nvda$|\bnvidia\b|^英伟达$|megaspeed|英伟达大劫案|专家解读英伟达/i.test(t))
      return "cluster:nvidia-nov9";
    if (/黃仁勳|^黄仁勋$|黄仁勋 megaspeed|黄仁勋我坚定/i.test(t))
      return "cluster:jensen-huang-affair-nov10";
    if (/大\s*快活|大快活快餐/i.test(t)) return "cluster:fairwood-nov10";
    if (/容祖兒演唱會|容祖儿演唱会/i.test(t)) return "cluster:joey-yung-concert-nov10";
    if (/^長假$|悠長假期|悠长假期/i.test(t)) return "cluster:long-vacation-viutv-nov10";
    if (/幻彩詠香江|幻彩咏香江/i.test(t)) return "cluster:symphony-of-lights-nov10";
    if (/跨越山海的双向奔赴|进博会.“一米展台”|进博会「一米展台」|浦江潮涌共赴进博|第九届进博会|进博会亮点/i.test(t))
      return "cluster:ciie-nov10";
    if (/学龄人口已经达峰|改造2万间4人|鼓励用人单位办托/i.test(t))
      return "cluster:ndrc-livelihood-nov10";
    if (/华为推出全新小折叠|华为小折叠电脑|华为曝光全新小折|华为matebook|matebookfolds|余承东用魔术打开华为/i.test(t))
      return "cluster:huawei-matebook-fold-nov10";
    if (/特斯拉中国10月销量|特斯拉国内10月销量/i.test(t))
      return "cluster:tesla-cn-oct-sales-nov10";
    if (/立陶宛.*台湾代表处|台湾代表处.*改名/i.test(t))
      return "cluster:lithuania-taiwan-office-nov10";
    if (/小米四款车|小米4款车|小米澎程n70|雷军回应10月|雷军回应小米澎程/i.test(t))
      return "cluster:xiaomi-auto-oct-nov10";
    if (/问界m9断轴/i.test(t)) return "cluster:aito-m9-axle-nov10";
    if (/勇士對鵜鶘|warriors vs pelicans/i.test(t)) return "cluster:gsw-pelicans-nov10";
    if (/^weather$|香港天氣|特別天氣提示/i.test(t)) return "cluster:hk-weather-nov9";
    if (/明天的天氣|hk weather|^天文台$|^天氣$|東北季風/i.test(t))
      return "cluster:hk-weather-nov9";
    if (/曼聯對阿斯頓維拉|man utd vs aston villa|曼联4-4维拉|曼联4-4维拉/i.test(t))
      return "cluster:manutd-villa-nov9";
    if (/電梯|电梯|人行天桥|便民扶梯|只建不养|建而不用|赣州连夜成立调查组/i.test(t))
      return "cluster:unused-lifts-nov9";
    if (/感悟五年规划|五年规划的中国智慧/i.test(t))
      return "cluster:five-year-plan-nov9";
    if (/光刻机|新一代光刻机/i.test(t))
      return "cluster:cn-lithography-nov9";
    if (/把想法带到中国就能实现|透过关键词解码进博会/i.test(t))
      return "cluster:ciie-nov9";
    if (/香港进口冷藏鸡腿|强力霉素超标/i.test(t))
      return "cluster:hk-chicken-doxy-nov9";
    if (/铁门.?特遣|特朗普威胁1小时炸38座桥|特遣行动正全面展开/i.test(t))
      return "cluster:trump-irongate-nov9";
    if (/油价一周暴跌超16%/i.test(t))
      return "cluster:oil-crash-nov9";
    if (/老人数量第一次比孩子多/i.test(t))
      return "cluster:cn-ageing-nov9";
    if (/双十一|雙十一|天猫双11/i.test(t))
      return "cluster:double11-nov9";
    if (/卫星互联网低轨29组/i.test(t))
      return "cluster:leo-sat-nov9";
    if (/新能源车电池面临脱保/i.test(t))
      return "cluster:nev-battery-warranty-nov9";
    if (/付鹏称ai浪潮全部亏损/i.test(t))
      return "cluster:fupeng-ai-nov9";
    if (/软银高杠杆押注ai|软银涡轮机订单违约/i.test(t))
      return "cluster:softbank-ai-nov9";
    if (/马斯克交棒孙正义|马斯克 openai|马斯克 OpenAI/i.test(t))
      return "cluster:musk-openai-nov9";
    if (/华为大折叠x9|荣耀700真机/i.test(t))
      return "cluster:huawei-fold-nov9";
    if (/claire liu|alexandra eala/i.test(t))
      return "cluster:claire-liu-nov9";
    if (/至尊沙田|大衛施華|大卫施华/i.test(t))
      return "cluster:david-silva-hk-nov8";
    if (/blg战胜t1|blg成首支|blg晋级s16|blg翻过了那座山|blg翻盘t1|blg对战t1|blg对战gen|faker告别s16|faker太夸张|faker尽力了|中国战队首次在世界赛bo5战胜t1|战胜t1 就在今天|xun艺高人胆大|bin 世一上|on萨勒芬妮|lpl终结t1|管泽元说blg|众解说回应blg|^t1$|lol 世界賽/i.test(t))
      return "cluster:lol-worlds-2026";
    if (/总书记投下庄严一票|全过程人民民主的庄严一票/i.test(t))
      return "cluster:xi-npc-vote-nov7";
    if (/暴雨暴雪大降温|8省份大到暴雪|大风\+寒潮|河北秦皇岛暴雪/i.test(t))
      return "cluster:cn-blizzard-nov8";
    if (/^earthquake$|日本地震|名古屋/i.test(t)) return "cluster:nagoya-quake-nov8";
    if (/以色列总统没有选择内塔尼亚胡|对手获权组阁 内塔尼亚胡/i.test(t))
      return "cluster:israel-eisenkot-nov8";
    if (/消费[“”"]新故事|共赴进博之约|进博会上的硬核|进博会10项黑科技|中国餐桌把东南亚榴莲/i.test(t))
      return "cluster:ciie-consumption-nov8";
    if (/ig0比3不敌gen|gen战胜ig|theshy评分|jiaqi失误|jiaqi评论区|ig队史首次|chovy首次|chovy刷新|chovy悟道|ig输gen|ig对战gen|ig选手赛后|blg lpl最后的希望|ruler谈ig/i.test(t))
      return "cluster:s16-ig-gen-nov8";
    if (/国乒男单今年6站|国乒六站冠军赛仅孙颖莎|国乒女单连输|国乒法兰克福冠军赛全军覆没/i.test(t))
      return "cluster:wtt-frankfurt-nov8";
    if (/奔驰承认l3|未来自动驾驶汽车变健身房/i.test(t)) return "cluster:benz-l3-nov8";
    if (/仰望鼎曜/i.test(t)) return "cluster:yangwang-altior-nov8";
    if (/富士康印度工厂/i.test(t)) return "cluster:foxconn-india-nov8";
    if (/人民网三评.?字节时间/i.test(t)) return "cluster:bytedance-time-nov8";
    if (/諾丁漢森林對曼城|诺丁汉森林对曼城|曼城离谱崩盘/i.test(t))
      return "cluster:forest-mancity-nov8";
    if (/瓦倫西亞對皇家馬德里|瓦伦西亚对皇家马德里|皇马与瓦伦西亚爆发冲突/i.test(t))
      return "cluster:valencia-madrid-nov8";
    if (/今天第27个中国记者节|当影视名场面遇到记者|以《武林外传》的方式打开记者节/i.test(t))
      return "cluster:journalists-day-nov8";
    if (/歼-15dt|歼-15DT/i.test(t)) return "cluster:fujian-j15dt-nov8";
    if (/^大衛施華$|^大卫施华$|至尊沙田/i.test(t)) return "cluster:david-silva-hk-nov8";
    if (/不想打工.的人形机器人|人形机器人在仓库吃灰/i.test(t))
      return "cluster:humanoid-robot-dust-nov8";
    if (/梁文锋deepseek不止国运级/i.test(t)) return "cluster:deepseek-liang-nov8";
    if (/黑客花15美元卷走币安/i.test(t)) return "cluster:binance-hack";
    if (/anthropic估值预期骤降/i.test(t)) return "cluster:anthropic-ipo";
    if (/苹果折叠屏铰链|iphone20外观|iphone18电池|史上电池容量最大标准iphone|网传18标准和18e|macbookneo系列|苹果披露机器人大脑/i.test(t))
      return "cluster:apple-hw-nov8";
    if (/多地官宣调整中小学上学时间/i.test(t)) return "cluster:school-time-nov8";
    if (/赵心童吴宜泽包揽斯诺克/i.test(t)) return "cluster:zhao-xintong-nov8";
    if (/我国新一代通信网重要突破/i.test(t)) return "cluster:cn-telecom-nov8";
    if (/马斯克高度评价中国车企/i.test(t)) return "cluster:musk-cn-auto-nov8";
    if (/苹果halo调用千问|宇树g1/i.test(t)) return "cluster:apple-qwen-unitree-nov8";
    if (/华为畅享100/i.test(t)) return "cluster:huawei-enjoy100-nov8";
    if (/美国大模型算力或搬中国/i.test(t)) return "cluster:us-compute-china-nov8";
    if (/央视曝光.“免费鉴宝/i.test(t)) return "cluster:cctv-antique-scam-nov8";
    if (/央企中国国新：将举报/i.test(t)) return "cluster:china-reform-holdings-nov8";
    if (/^羅艷卿$|^罗艳卿$/i.test(t)) return "cluster:lo-yim-hing-100";
    if (/^公仔 麵$|^公仔麵$|^公仔面$/i.test(t)) return "cluster:doll-noodles-nov7";
    if (/美國中期選舉|美国中期选举|中期选举|^中期選舉$|midterm elections|us midterm|us election|democratic party|republican party|美媒预计民主党|美国举行中期选举|美国中期选举杀出|特朗普中期选举|中期选举的四个|民主党称数据中心|民主党ai监管/i.test(t))
      return "cluster:us-midterms-2026";
    if (/马兴瑞被提起公诉|^马兴瑞$/i.test(t)) return "cluster:ma-xingrui-indictment";
    if (/^金价$|金价急涨买还是卖/i.test(t)) return "cluster:gold-price-nov5";
    if (/^a股$|a股今天继续大涨|创业板指翻红|美股史诗级暴涨|美股收盘 中国资产爆发/i.test(t))
      return "cluster:ashare-us-rebound-nov5";
    if (/内存涨价|内存短缺|存储巨头预警|手机厂商囤货锁产能/i.test(t))
      return "cluster:memory-price-hike";
    if (/6g有啥不一样|6g来了能做啥|乌镇峰会解锁6g|重温习主席的乌镇/i.test(t))
      return "cluster:wuzhen-6g-nov5";
    if (/福建舰/i.test(t)) return "cluster:fujian-carrier-nov5";
    if (/广东明确：手机|电话手表不得带入校/i.test(t)) return "cluster:gd-phone-ban-nov5";
    if (/深圳禁鸣喇叭/i.test(t)) return "cluster:sz-horn-ban-nov5";
    if (/第九届进博会|进博会亮点/i.test(t)) return "cluster:ciie-9-nov5";
    if (/嫁金钗/i.test(t)) return "cluster:gilded-hairpin-ai";
    if (/全面从严治党|全面从严治军/i.test(t)) return "cluster:plenum-party-pla";
    if (/長者\s*日|百佳超級市場/i.test(t)) return "cluster:hk-senior-day";
    if (/^立冬$|今日立冬|立冬 2026|立冬时节|立冬上淘宝|立冬了又可以看/i.test(t))
      return "cluster:lidong-2026";
    if (/t1 vs kc|t1战胜kc|t1淘汰kc|t1晋级半决赛|s16半决赛|faker说很可惜blg/i.test(t))
      return "cluster:t1-s16-nov7";
    if (/特朗普任命新白宫办公厅主任/i.test(t)) return "cluster:trump-chief-staff-nov7";
    if (/特朗普称打伊朗不算战争/i.test(t)) return "cluster:trump-iran-nov7";
    if (/谁在把女性隐私|人民日报评女厕偷拍|偷拍黑产/i.test(t))
      return "cluster:hidden-camera-nov7";
    if (/全过程人民民主的庄严一票/i.test(t)) return "cluster:xi-npc-vote-nov7";
    if (/余艳红/i.test(t)) return "cluster:yu-yanhong-nov7";
    if (/第三个4万亿城市|深圳gdp/i.test(t)) return "cluster:sz-4tn-gdp-nov7";
    if (/鹏城花开共赴apec|康辉深圳拍视频/i.test(t)) return "cluster:sz-apec-flowers-nov7";
    if (/小米澎程主驾车门/i.test(t)) return "cluster:xiaomi-pengcheng-crash-nov7";
    if (/iphone20按键|苹果静音键将退幕/i.test(t)) return "cluster:iphone20-buttons-nov7";
    if (/天宫.将迎首位外籍|中国空间站将迎来1名外籍|外籍航天员/i.test(t))
      return "cluster:css-foreign-astronaut-nov7";
    if (/触屏macbook|触控macbook|苹果首款触控|macbookpro 硬件/i.test(t))
      return "cluster:macbook-touch-nov7";
    if (/惠康88|百佳 88|屈臣氏88/i.test(t)) return "cluster:hk-88off-nov7";
    if (/^八達通$|^八达通$/i.test(t)) return "cluster:octopus-nov7";
    if (/^圍標$|^围标$/i.test(t)) return "cluster:hk-bid-rigging-nov7";
    if (/^人民币$|^人民幣$/i.test(t)) return "cluster:rmb-nov7";
    if (/艾佛頓對科芬特里|愛華頓 對 考文垂|everton.*coventry/i.test(t))
      return "cluster:everton-coventry-nov7";
    if (/中央气象台发布暴雪|暴雪黄色预警/i.test(t)) return "cluster:cma-blizzard-nov7";
    if (/首套首条首台/i.test(t)) return "cluster:hardcore-tech-nov7";
    if (/波尔津吉斯/i.test(t)) return "cluster:porzingis-nov7";
    if (/^公仔麵$|^公仔面$/i.test(t)) return "cluster:doll-noodles-nov7";
    if (/^楊受成$|^杨受成$/i.test(t)) return "cluster:yeung-sau-shing-nov7";
    if (/神24载人飞行任务标识/i.test(t)) return "cluster:shenzhou24-logo-nov7";
    if (/特斯拉将逐步停产cybertruck/i.test(t)) return "cluster:cybertruck-nov7";
    if (/iphoneduo适配|苹果高管回应iphoneduo/i.test(t)) return "cluster:iphone-duo-adapt-nov7";
    if (/谷神星二号/i.test(t)) return "cluster:ceres-2-nov7";
    if (/微软收缩ai算力/i.test(t)) return "cluster:msft-gpu-lease-nov7";
    if (/deepseek主动/i.test(t)) return "cluster:deepseek-cn-chips-nov7";
    if (/收1\.98万误转账/i.test(t)) return "cluster:mistaken-transfer-nov7";
    if (/黃之鋒|黄之锋/i.test(t)) return "cluster:joshua-wong";
    if (/布拉格斯拉維亞對兵工廠|slavia prague vs arsenal/i.test(t))
      return "cluster:slavia-arsenal-ucl";
    if (/萊比錫rb對曼城|leipzig.*man city/i.test(t)) return "cluster:leipzig-city-ucl";
    if (/前claude code|cat wu|加入openai/i.test(t)) return "cluster:cat-wu-openai";
    if (/苹果天气|iphone系统天气|iphone天气|气象局回应苹果|苹果客服回应天气|苹果已修复天气|天气bug|天气app预报极端/i.test(t))
      return "cluster:iphone-weather-bug-nov4";
    if (/^fraud$|^詐騙$|^诈骗$|電信詐騙|电信诈骗|清华留英硕士|疑遇电诈|东南亚电诈/i.test(t))
      return "cluster:hk-fraud";
    if (/曼聯對羅馬|man utd vs roma/i.test(t)) return "cluster:manutd-roma-ucl";
    if (/巴塞隆納對阿斯頓維拉|barcelona vs aston villa|巴萨3-0阿斯顿维拉/i.test(t))
      return "cluster:barca-villa-ucl";
    if (/上汽奥迪.*买一赠一|买一赠一.*立案/i.test(t)) return "cluster:saic-audi-promo";
    if (/小鹏mona|mona l05/i.test(t)) return "cluster:xpeng-mona-l05";
    if (/美的.*回购/i.test(t)) return "cluster:midea-buyback";
    if (/王毅.*菲律宾|不可容忍.*菲律宾/i.test(t)) return "cluster:wangyi-philippines";
    if (/10万亿元大产业|集成电路等6大/i.test(t)) return "cluster:ndrc-10tn-industries";
    if (/deepseekv5|deepseek v5|昇腾训练/i.test(t)) return "cluster:deepseek-v5";
    if (/百\s*佳\s*88|百佳超市|parknshop/i.test(t)) return "cluster:parknshop-88";
    if (/小米su7u|su7u纽北/i.test(t)) return "cluster:xiaomi-su7u-nurb";
    if (/贺兰山失联|深圳女孩/i.test(t)) return "cluster:sz-helan-missing";
    if (/特朗普称年底结束对以色列/i.test(t)) return "cluster:trump-israel-aid";
    if (/^天氣$|^weather$|明天的天氣|天氣預報|香港天文台|^天文台$/.test(t))
      return "cluster:hk-weather-nov3";
    if (/iphone\s*duo|iphoneduo|特努斯回应|特努斯称iphone|一个成功的黄牛|duo屏幕/i.test(t))
      return "cluster:iphone-duo";
    if (/雷军误写小米yu7|雷军：小米yu7|雷军回应小米yu7|小米yu7保值|yu7一年期保值|yu7一年保值/i.test(t))
      return "cluster:xiaomi-yu7-nov3";
    if (/世界互联网大会乌镇|乌镇峰会|举报共治 护企远航|9图看中国互联网|全球仍有约20亿人尚未接入互联网/.test(t))
      return "cluster:wuzhen-wic-2026";
    if (/母亲河|黄河治理80年|让母亲河永续|让这条母亲河/.test(t)) return "cluster:yellow-river-80";
    if (/最强厄尔尼诺|厄尔尼诺影响明显/.test(t)) return "cluster:elnino-2026";
    if (/央行出手缓释人民币|外汇存款准备金率/.test(t)) return "cluster:pboc-fx-rrr-nov3";
    if (/特朗普放话不在乎台海|没人在乎台海/.test(t)) return "cluster:trump-taiwan-strait";
    if (/利物浦對兵工廠|liverpool vs arsenal|阿仙奴/.test(t))
      return "cluster:liverpool-arsenal-nov3";
    if (/gpt6不训练|gpt-6|gpt6/.test(t)) return "cluster:gpt6-weights";
    if (/社保欠缴处罚/.test(t)) return "cluster:social-security-fine";
    if (/国际油价大幅下跌|美袭击伊朗格什姆|美官员称美袭击伊朗/.test(t))
      return "cluster:oil-iran-qeshm";
    if (/美佛州坠机|美坠机遇难者/.test(t)) return "cluster:florida-jet-crash";
    if (/張世華醫生|^張世華$/.test(t)) return "cluster:cheung-sai-wah";
    if (/周慧賢|aqua chow/.test(t)) return "cluster:aqua-chow-trial";
    if (/邱達根|曾俊華/.test(t)) return "cluster:chiu-tsang-crowd";
    if (/佳宝食品|佳寶食品/.test(t)) return "cluster:kaibo-8off";
    if (/港\s*漂|^港漂$/.test(t)) return "cluster:hk-drifters";
    if (/紐卡索聯對艾佛頓|newcastle vs everton/.test(t)) return "cluster:newcastle-everton";
    if (/勇士對太陽|warriors vs suns/.test(t)) return "cluster:warriors-suns";
    if (/美國中期選舉|^中期選舉$/.test(t)) return "cluster:us-midterms-2026";
    if (/kimi antonelli|\bf1\b|formula 1/.test(t)) return "cluster:f1-antonelli";
    if (/陳奕迅演唱會抽籤|eason chan 抽籤|陳奕迅抽籤/.test(t))
      return "cluster:eason-cityline";
    if (/切爾西對曼聯|chelsea vs man utd|車路士對曼聯/i.test(t))
      return "cluster:chelsea-manutd-2026";
    if (/北都馬拉松|北部都會區馬拉松|北部都会区马拉松/i.test(t))
      return "cluster:northern-metropolis-marathon";
    if (/雷军回应小米汽车10月|李肖爽回应小米汽车10月|小米汽车10月交付/i.test(t))
      return "cluster:xiaomi-oct-deliveries";
    if (/不要加杠杆太吓人了/i.test(t)) return "cluster:ashare-leverage";
    if (/巴塞隆納對艾拉維斯|barcelona vs alavés|barcelona vs alaves/i.test(t))
      return "cluster:barca-alaves";
    if (/熱刺對水晶宮/i.test(t)) return "cluster:spurs-palace";
    if (/ac米蘭對國際米蘭/i.test(t)) return "cluster:milan-derby";
    if (/内存涨价手机售价|内存涨价用户换机/i.test(t)) return "cluster:memory-price-hike";
    if (/DeepSeek发布全新Agent/i.test(t)) return "cluster:deepseek-agent";
    if (/梦舟揽月|中国人登月不是说说|载人月球探测|我国计划2030年前载人登月/i.test(t))
      return "cluster:cn-moon-2030";
    if (/蔡磊.*脑机|脑机接口拥抱儿子/i.test(t)) return "cluster:cai-lei-bci";
    if (/近5000字公报|解读持之以恒推进全面从严治党|党的二十届五中全会侧记/i.test(t))
      return "cluster:plenum-20-5";
    if (/国乒男单全部出局|国乒男单连续三届|国乒男单无缘蒙彼利埃|国乒包揽女单四强|孙颖莎把早田希娜|蒯曼4比2淘汰张本美和|蒯曼说赢在有必胜信念|林诗栋3比4负莫雷加德/i.test(t))
      return "cluster:wtt-montpellier-2026";
    if (/何永賢|房屋局局長|房屋署/.test(t)) return "cluster:winnie-ho-resign";
    if (/\bbinance\b|binance hack|bitcoin price usd/i.test(t)) return "cluster:binance-hack";
    if (/萬聖節|halloween|trick or treat/i.test(t)) return "cluster:halloween-2026";
    if (/美酒佳餚/.test(t)) return "cluster:wine-dine-2026";
    if (/英特尔创52|英特尔美股暴跌|英特尔暴跌|纳指收跌2\.9|英特尔暴跌28|^英特尔$|英特尔暴跌原因/.test(t))
      return "cluster:intel-crash";
    if (/蘋果反超英伟达|苹果反超英伟达/.test(t)) return "cluster:aapl-nvda-mcap";
    if (/华尔街|華爾街|intel 股價/.test(t)) return "cluster:intel-crash";
    if (/习近平同德国总统|施泰因迈尔/.test(t)) return "cluster:steinmeier-china";
    if (/生娃基本不花钱/.test(t)) return "cluster:childbirth-free-2026";
    if (/深圳小学生用流利英语/.test(t)) return "cluster:sz-apec-kids";
    if (/香港警方捣毁涉黑/.test(t)) return "cluster:hk-triad-drugs";
    if (/076型兩棲|076型两栖|四川舰/.test(t)) return "cluster:type-076";
    if (/中方对此强烈不满|联邦通信委员会/.test(t)) return "cluster:mofcom-fcc";
    if (/日本访华代表团鞠躬/.test(t)) return "cluster:murayama-apology";
    if (/一次性内裤终于有了/.test(t)) return "cluster:disposable-underwear";
    if (/钱学森逝世17/.test(t)) return "cluster:qian-xuesen-17";
    if (/国安部披露.“黑飞”|黑飞”侵入军机/.test(t)) return "cluster:mss-drone";
    if (/关系民生的大事”务必抓实|供电供热/.test(t)) return "cluster:winter-heating";
    if (/中国爆款AI漫剧/.test(t)) return "cluster:ai-manhua";
    if (/小区物业退场/.test(t)) return "cluster:property-mgmt";
    if (/工资发到数币钱包/.test(t)) return "cluster:ecny-payroll";
    if (/76人對尼克|76人vs尼克斯/.test(t)) return "cluster:nba-76ers-knicks";
    if (/勒阿弗爾對巴黎聖日耳曼/.test(t)) return "cluster:ligue1-psg";
    if (/cathay pacific/i.test(t)) return "cluster:cathay";
    if (/开创新时代管党治党|不怕远征难|红军突围靠打不靠让|系列长征辟谣/.test(t))
      return "cluster:long-march-90";
    if (/阿维塔省钱|阿维塔摆拍/.test(t)) return "cluster:avatr-sales";
    if (/赛力斯日赚|赛力斯第三季度净利润/.test(t)) return "cluster:aito-seres";
    if (/小米新su7ultra|小米 宁德时代|小米入股欣旺达|欣旺达 宁德|理想 欣旺达|小米龙甲电池|小米 欣旺达/i.test(t))
      return "cluster:xiaomi-sunwoda";
    if (/长鑫科技q3/i.test(t)) return "cluster:cxmt-dram";
    if (/金球奖公布投票/.test(t)) return "cluster:ballon-dor-2026";
    if (/麥巴比|姆巴佩说了什么|姆巴佩说了啥|姆巴佩不当|姆巴佩言論|姆巴佩辱華|姆巴佩辱华|姆巴佩的“天价”|西媒就姆巴佩|皇马道歉|姆巴佩恐面临|姆巴佩的道歉|曝有皇马高管|皇马道歉完还须补课|皇马道歉姗姗来迟/.test(t))
      return "cluster:mbappe-china-comments";
    if (/劉延東|刘延东/.test(t)) return "cluster:liu-yandong";
    if (/乔布斯嘲讽的触屏|苹果发布首款触控屏|macbook pro|macbookpro|触屏macbook|触控屏macbook|触控版苹果笔记本|苹果ceo回应做触屏|macbook发光logo|^苹果发布会$|苹果发布会/i.test(t))
      return "cluster:apple-macbook-touch";
    if (/巴基斯坦对台湾|对台湾地区航司关闭领空|对台湾航司关闭领空/.test(t))
      return "cluster:pakistan-taiwan-airspace";
    if (/三丽鸥致歉|三丽鸥将与抹黑|王者荣耀等游戏与三丽鸥/.test(t)) return "cluster:sanrio-apology";
    if (/特大暴雪暴雨|新一轮冷空气将来袭/.test(t)) return "cluster:cn-cold-air-oct";
    if (/^关键密码$|全面从严治党为世界提供/.test(t)) return "cluster:xi-cpc-105";
    if (/99新手机成抢手货|二手手机交易火爆/.test(t)) return "cluster:sz-huaqiangbei-phones";
    if (/华为制药军团/.test(t)) return "cluster:huawei-pharma";
    if (/华为阔直板|星芒新机为阔直板|子品牌首款新机疑似阔直板/.test(t))
      return "cluster:huawei-wide-candybar";
    if (/创业板指跌逾3%|^a股$|深赛格跌停/.test(t)) return "cluster:ashare-oct29";
    if (/gemini 4 carbon|谷歌发布gemini 4/.test(t)) return "cluster:gemini-4-carbon";
    if (/理想i6|2026款理想i6/.test(t)) return "cluster:li-auto-i6";
    if (/微信新功能来了：只用动嘴|只用动嘴/.test(t)) return "cluster:wechat-voice-ai";
    if (/cityline 陳奕迅|陳奕迅抽籤|eason chan 抽籤/.test(t)) return "cluster:eason-cityline";
    if (/利物浦對切爾西|liverpool vs chelsea/.test(t)) return "cluster:efl-liverpool-chelsea";
    if (/曼城對布萊頓|man city vs brighton/.test(t)) return "cluster:efl-city-brighton";
    if (/阿维塔新车发布会取消/.test(t)) return "cluster:avatr-event-cancel";
    if (/超十万人报名华为乾崑|华为乾崑智驾公开赛/.test(t)) return "cluster:huawei-qiankun-race";
    if (/mona l05/i.test(t)) return "cluster:xpeng-mona-l05";
    if (/一加ace7|一加Ace7/i.test(t)) return "cluster:oneplus-ace7";
    if (/美联储宣布维持利率|美联储主席宣布将减少议息/.test(t)) return "cluster:fed-hold-oct28";
    if (/西班牙高铁相撞|西班牙列车相撞/.test(t)) return "cluster:spain-hsr-crash";
    if (/孙玉菡|宏福苑/.test(t)) return "cluster:chris-sun";
    if (/^samsung$|三星电子q3/i.test(t)) return "cluster:samsung-hk";
    if (/^奶茶$/.test(t)) return "cluster:hk-milk-tea";
    if (/google stock|^goog$|^googl$/.test(t)) return "cluster:google-stock";
    if (/灰狼對勇士|timberwolves vs warriors/.test(t)) return "cluster:nba-wolves-warriors";
    if (/伯恩茅斯對阿斯頓維拉/.test(t)) return "cluster:efl-bournemouth-villa";
    if (/^英聯盃$|^efl cup$/.test(t)) return "cluster:efl-cup";
    if (/^银行$|^退休金$/.test(t)) return "cluster:hk-bank-pension";
    if (/张本智和止步|张本智和爆冷|高茨生涯首次击败张本智和/.test(t))
      return "cluster:harimoto-montpellier";
    if (/ig时隔2565|ig从涅槃|ig战胜lyon|ig冠军相|ig抽到t1|ig拆迁|lyon对战ig/i.test(t))
      return "cluster:ig-s16-quarters";
    if (/多地以旧换新上新/.test(t)) return "cluster:tradein-subsidy-2026";
    if (/中国“智造家”加速出海|第140届广交会第二期/.test(t))
      return "cluster:canton-fair-140";
    if (/华为“天才少年”杨玉雯|杨玉雯加盟南京大学/.test(t))
      return "cluster:huawei-yang-yuwen";
    if (/陌生电话接通量暴跌/.test(t)) return "cluster:stranger-calls";
    if (/美股收盘：sk海力士|sk海力士涨超13/i.test(t)) return "cluster:sk-hynix-rally";
    if (/李大钊诞辰137/.test(t)) return "cluster:li-dazhao-137";
    if (/德国与日本将加强军事合作/.test(t)) return "cluster:de-jp-military";
    if (/王腾今日宜休发布会/.test(t)) return "cluster:wang-teng-event";
    if (/沈大師|沈大师|沈振盈|沈大師離世/.test(t)) return "cluster:master-shum";
    if (/hkexpress|hong kong express|香港快運/.test(t)) return "cluster:hk-express";
    if (/ballon d'or|金球獎|金球奖|凯恩获2026|凯恩荣膺金球|凯恩获金球|姆巴佩言论|^姆巴佩$/.test(t))
      return "cluster:ballon-dor-2026";
    if (/徽剑|柬埔寨电诈大佬|电诈大佬刘忍/.test(t)) return "cluster:huijian-scam";
    if (/ios\s*27\.2|iOS27\.2/i.test(t)) return "cluster:ios27-2";
    if (/iphone\s*duo|iphoneduo|富士康员工曝/i.test(t)) return "cluster:iphone-duo";
    if (/anthropic|史上最大ipo|史上最亏ai|华尔街算力融资/i.test(t))
      return "cluster:anthropic-ipo";
    if (/华强北内存|内存条有价无市|内存条价格一年/.test(t)) return "cluster:huaqiangbei-ram";
    if (/二十届五中全会|持之以恒推进全面从严治党/.test(t)) return "cluster:plenum-20-5";
    if (/熱帶\s*氣旋|热带气旋/.test(t)) return "cluster:hk-storm";
    if (/石鼓洲/.test(t)) return "cluster:shek-kwu-chau";
    if (/皇\s*崗\s*口岸|皇岗口岸/.test(t)) return "cluster:hk-border";
    if (/kimi致歉|kimi k3\.1/i.test(t)) return "cluster:kimi-k31";
    if (/央行发公告 设立新工具|债市非银大额赎回|bnsf/i.test(t))
      return "cluster:pboc-bnsf";
    if (/国考报名确认/.test(t)) return "cluster:guokao-2027";
    if (/减缓岗位替代|人工智能时代 如何减缓/.test(t)) return "cluster:ai-jobs-policy";
    if (/医保钱包可为老家父母/.test(t)) return "cluster:yibao-wallet";
    if (/德国总统抵达安徽|施泰因迈尔/.test(t)) return "cluster:steinmeier-china";
    if (/看不见的外贸|数说中国外贸/.test(t)) return "cluster:cn-token-export";
    if (/73名省部级/.test(t)) return "cluster:discipline-73";
    if (/纯电小车变味|第二代海鸥/.test(t)) return "cluster:byd-seagull2";
    if (/手机越卖越少越卖越贵/.test(t)) return "cluster:phone-shipments";
    if (/上甘岭寄来的表情包|抗美援朝出国作战76/.test(t))
      return "cluster:korean-war-76";
    if (/俄警告日本：走复仇主义/.test(t)) return "cluster:ru-jp-revanchism";
    if (/ipad mini/i.test(t)) return "cluster:ipad-mini-8";
    if (/^ai bubble$/.test(t)) return "cluster:ai-bubble";
    if (/^天文台$/.test(t)) return "cluster:hk-observatory";
    if (/^業主$/.test(t)) return "cluster:hk-owners";
    if (/樊振東|樊振东/.test(t)) return "cluster:fan-zhendong";
    if (/多家A股半导体龙头/.test(t)) return "cluster:a-share-semis";
    if (/中资网贷在印度/.test(t)) return "cluster:cn-npl-india";
    if (/每个软件都搞AI/.test(t)) return "cluster:ai-app-fatigue";
    if (/豆包手机二代/.test(t)) return "cluster:doubao-phone";
    if (/在欧中国汽车季度销量/.test(t)) return "cluster:cn-eu-auto";
    if (/DeepSeek为何开源/.test(t)) return "cluster:deepseek-oss";
    if (/人造太阳正在变为现实/.test(t)) return "cluster:hefei-east";
    if (/美股三大指数集体收涨/.test(t)) return "cluster:us-stocks";
    if (/金价持续回落/.test(t)) return "cluster:gold-price";
    if (/15个中央巡视组/.test(t)) return "cluster:inspection-round8";
    if (/AI伪人广告/.test(t)) return "cluster:ai-fake-ads";
    if (/台湾光复|太空视角俯瞰台湾|这是中国台湾省|东部战区发布台湾光复|台湾光复这条战线/.test(t))
      return "cluster:taiwan-retrocession-81";
    if (/抗美援朝出国作战76|抗美援朝.*76周年/.test(t)) return "cluster:korean-war-76";
    if (/出口首破8万亿|“新”字挑大梁/.test(t)) return "cluster:cn-export-8tn";
    if (/总书记这样.“数”说长征|数”说长征/.test(t)) return "cluster:long-march-90";
    if (/金价大跌.*水贝|深圳水贝又被挤爆/.test(t)) return "cluster:sz-shuibei-gold";
    if (/人民日报评.*不愿接陌生电话|人们不愿接陌生电话/.test(t))
      return "cluster:stranger-calls";
    if (/广州新规.*电鸡|电鸡.*多次违法/.test(t)) return "cluster:gz-ebike-rules";
    if (/爱马仕.*卖不动|爱马仕称中国市场/.test(t)) return "cluster:hermes-china";
    if (/无侦-7|无侦7/.test(t)) return "cluster:wz7-recon";
    if (/the weeknd|the weekend|啟德體育園|启德体育园/.test(t))
      return "cluster:weeknd-kaitak";
    if (/金钟奖|金鐘獎/.test(t)) return "cluster:golden-bell-2026";
    if (/chelsea vs spurs|車路士對熱刺|^車路士$/.test(t)) return "cluster:chelsea-spurs";
    if (/兵工廠對艾佛頓/.test(t)) return "cluster:arsenal-everton";
    if (/拜仁慕尼黑足球俱樂部|^拜仁慕尼黑$/.test(t)) return "cluster:bayern";
    if (/徐嘉余50米仰泳/.test(t)) return "cluster:xu-jiayu-wr";
    if (/渝昆高铁全线铺轨/.test(t)) return "cluster:yukun-hsr";
    if (/不能让车企随便整活儿/.test(t)) return "cluster:auto-rush-rules";
    if (/国考83个职位无人/.test(t)) return "cluster:guokao-2027";
    if (/上海转移避险群众/.test(t)) return "cluster:hk-storm";
    if (/曝手机平板产品线将停更|数码闲聊站曝多款产品线停更/.test(t))
      return "cluster:phone-line-pause";
    if (/小鹏副总裁回应老登|小鹏老登营销/.test(t)) return "cluster:xpeng-laodeng";
    if (/最高法披露.“北大包丽案”|北大包丽案/.test(t)) return "cluster:pku-baoli";
    if (/车辆被撞报废安全气囊未弹.*小鹏/.test(t)) return "cluster:xpeng-airbag";
    if (/西藏.*地震|那曲地震|巴青|余震413|地震已致|地震亲历|牦牛同时奔跑|驰援西藏|西部战区.*西藏|西藏启动自然灾害|地震后巴青|震区酒店|警惕涉西藏巴青|西藏地震灾区卫星|拉张型破裂|生命三角/.test(t))
      return "cluster:tibet-quake-2026";
    if (/减缓人工智能|国办发文减缓人工智能|AI就业替代减缓/.test(t)) return "cluster:ai-jobs-policy";
    if (/中共中央政治局10月23|政治局10月23日召开/.test(t)) return "cluster:politburo-oct23";
    if (/孤儿车|维修经济性纳入新车/.test(t)) return "cluster:nev-orphan-cars";
    if (/kimi k3\.1|kimik3\.1|月之暗面发布最强|月之暗面开源大模型/.test(t)) return "cluster:kimi-k31";
    if (/遥感五十号|火箭云|长征六号|一抬头看见中国航天|北京天空飞过火箭云|^火箭云$|绝美“火箭云”|老君山云海之上看火箭/.test(t))
      return "cluster:cz6-rocket-cloud";
    if (/deepseek完成1000亿|deepseek完成千亿|DeepSeek新版本太抠门/.test(t)) return "cluster:deepseek-funding";
    if (/lol worlds|lol 世界賽|\blpl\b|s16|blg|tes不敌|tes拿下lpl|al输给kc|ig被gen|ig战胜|ig拿下lpl|瑞士轮|dk世界赛翻盘|英雄联盟回应ig|\bhle gen\b|^lol$/.test(t))
      return "cluster:lol-worlds-2026";
    if (/娃哈哈.*辞职|许思敏/.test(t)) return "cluster:wahaha-chair";
    if (/普京三问/.test(t)) return "cluster:putin-ukraine-q";
    if (/白宫称第一夫人促成俄乌|俄乌局部停火/.test(t)) return "cluster:melania-ceasefire";
    if (/特朗普称可能对伊/.test(t)) return "cluster:trump-iran-strike";
    if (/俄开始对美供应柴油/.test(t)) return "cluster:ru-us-diesel";
    if (/寒武纪/.test(t)) return "cluster:cambricon-q3";
    if (/仰望hu|仰望超豪轿车/.test(t)) return "cluster:yangwang-hu";
    if (/居民用电量10年来首次/.test(t)) return "cluster:power-use-drop";
    if (/订单排到2031|重量级国货爆单|全球超八成新船|造船业三大指标/.test(t))
      return "cluster:china-shipbuilding";
    if (/国际油价飙涨/.test(t)) return "cluster:oil-overnight";
    if (/两未成年人向火锅小便/.test(t)) return "cluster:hotpot-spit-case";
    if (/独行侠步行者/.test(t)) return "cluster:nba-mavs-pacers";
    if (/\bkddi\b/.test(t)) return "cluster:kddi-outage";
    if (/^fraud$|^詐騙$|^诈骗$/.test(t)) return "cluster:hk-fraud";
    if (/ai短剧公司几乎不需要/.test(t)) return "cluster:ai-short-drama-jobs";
    if (/红星照耀青春长征路|党和人民军队铿锵前进/.test(t))
      return "cluster:long-march-90";
    if (/^朱振國$/.test(t)) return "cluster:chu-chun-kwok";
    if (/縉庭山|婿麻山|陳 浩文|陈浩文/.test(t)) return "cluster:the-pavilia-inspector";
    if (/^八達通$|^八达通$/.test(t)) return "cluster:octopus-card";
    if (/^工資$|^工會$/.test(t)) return "cluster:hk-wages";
    if (/定期\s*存款/.test(t)) return "cluster:hk-time-deposit";
    if (/解放军三面围台|围台演习/.test(t)) return "cluster:pla-taiwan-drill";
    if (/芯片人才百万年薪/.test(t)) return "cluster:chip-talent-pay";
    if (/苹果办公三件套下架/.test(t)) return "cluster:apple-iwork-delist";
    if (/奥迪中国|曝奥迪华为合作开发a8/.test(t)) return "cluster:audi-china-huawei";
    if (/时速400公里|cr450/.test(t)) return "cluster:cr450-400kmh";
    if (/利雅得传出爆炸/.test(t)) return "cluster:riyadh-explosions";
    if (/奔赴香港假日狂欢/.test(t)) return "cluster:hk-holiday-carnival";
    if (/ai裁员越来越普遍/.test(t)) return "cluster:ai-layoffs";
    if (/76人對騎士|76ers vs cavaliers|76人vs骑士|骑士vs76人|76人快攻/.test(t))
      return "cluster:nba-76ers-cavs";
    if (/^赛马$|^拳馬$/.test(t)) return "cluster:hk-racing";
    if (/张志超案改判无罪/.test(t)) return "cluster:zhang-zhichao";
    if (/土耳其新教材虚构新疆/.test(t)) return "cluster:turkey-xinjiang-textbook";
    if (/全球超八成新船订单/.test(t)) return "cluster:china-shipbuilding";
    if (/^chiikawa$/.test(t)) return "cluster:chiikawa-ana";
    if (/^郭晶晶$/.test(t)) return "cluster:guo-jingjing";
    if (/^黃得生$/.test(t)) return "cluster:wong-tak-sang";
    if (/^葉蒨文$/.test(t)) return "cluster:sally-yeh";
    if (/特朗普痛批詹姆斯/.test(t)) return "cluster:trump-lebron";
    if (/国乒女团2比3|国乒男团夺亚锦赛|林诗栋回应国乒|国乒女团 桥本|张本智和/.test(t))
      return "cluster:attc-2026";
    if (/anthropic推出个人智能体/.test(t)) return "cluster:anthropic-agent";
    if (/伯恩茅斯對ac米蘭|伯恩茅斯對托里夫/.test(t)) return "cluster:uel-bournemouth-milan";
    if (/亞布洛內茨對布萊頓|亚布洛内茨/.test(t)) return "cluster:uel-jablonec-brighton";
    if (/走好新时代的长征路|它们为什么都叫.“长征”|我想记住你的名字 走你所走的长路|今天再唱《七律·长征》|400多件长征文物|把我撂得高高的|我们的长征路|^长征$|伟大远征|长征胜利90|小红军的长征|红军传单|夹金山|局部打光了|长征是刻在大国重器|让总书记驻足的长征|红军为何总能绝处逢生|大力弘扬伟大长征/.test(t))
      return "cluster:long-march-90";
    if (/科莫對曼聯|como vs man utd|^como$|曼联1比4惨负科莫|曼联1比4惨败科莫|曼联主帅回应不敌科莫|科莫vs曼联/i.test(t))
      return "cluster:ucl-como-utd";
    if (/拜仁慕尼黑對兵工廠|bayern vs arsenal|^arsenal$/i.test(t))
      return "cluster:ucl-bayern-arsenal";
    if (/^php$|php 問題|php出现严重漏洞|cve-2026-109618|全球70%网站都危险了/i.test(t))
      return "cluster:php-cve-2026";
    if (/皇家馬德里對萊比錫|皇马4比1大胜莱比锡/i.test(t))
      return "cluster:ucl-madrid-leipzig";
    if (/中国这一冠 等了20年|中国体操女队终结美国7连冠|中国体操姑娘们哭了|中国体操女团时隔20年夺冠|中国体操女团12套全顺|中国体操女队锁定洛杉矶|邱祺缘 体操世锦赛/.test(t))
      return "cluster:gymnastics-wch-2026";
    if (/地铁站内看书5小时被扣15元/.test(t))
      return "cluster:gz-metro-timeout";
    if (/广东一小区疑现大量骨灰房/.test(t))
      return "cluster:taishan-ashes";
    if (/问界回应车辆起火|问界m9起火|问界m9事故|问界称起火车辆|三问问界神木|问界m9 aeb/i.test(t))
      return "cluster:aito-m9-fire";
    if (/这台世界顶尖大科学装置首次出光|shine|硬x射线自由电子激光/i.test(t))
      return "cluster:shine-fel";
    if (/宇树机器人展示举起汽车救人/.test(t))
      return "cluster:unitree-car-rescue";
    if (/小米成立独立汽车安全研究中心/.test(t))
      return "cluster:xiaomi-auto-safety";
    if (/泽连斯基重大转变|泽连斯基：乌方支持尽快启动三方会谈/.test(t))
      return "cluster:zelensky-talks";
    if (/红果把观众的时间标好了价|红果短剧自砍摇钱树|红果短剧暂无全面收费|红果短剧回应金币|红果短剧 金币/.test(t))
      return "cluster:hongguo-drama";
    if (/14家银行叫停或限制个人异地存款/.test(t))
      return "cluster:bank-remote-deposit";
    if (/牙膏分类新规来了/.test(t))
      return "cluster:toothpaste-rules";
    if (/星巴克的沙发不养闲人/.test(t))
      return "cluster:starbucks-seat";
    if (/全国流行.“拼大学”/.test(t))
      return "cluster:merge-universities";
    if (/全球首款乙肝功能性治愈药物/.test(t))
      return "cluster:hep-b-cure";
    if (/^羅文$/.test(t))
      return "cluster:roman-tam";
    if (/^琵 眼$|超强台风蔷琵逼近中国/.test(t))
      return "cluster:hk-storm";
    if (/马斯克建议太空芯片|马斯克公布重大利好/.test(t))
      return "cluster:musk-space-chip";
    if (/黄仁勋谈智力变成商品|黄仁勋称不能监管不存在的东西/.test(t))
      return "cluster:nvidia-huang";
    if (/中国飞行汽车交付阿联酋/.test(t))
      return "cluster:flying-car-uae";
    if (/雷军参观小米汽车北京设计中心/.test(t))
      return "cluster:xiaomi-pengcheng";
    if (/诺奖得主称ai不会替代医生/i.test(t))
      return "cluster:nobel-ai-doctors";
    if (/五部门发布骗局风险提示/.test(t))
      return "cluster:soe-job-scam";
    if (/伟大远征|长征胜利90|小红军的长征|红军传单|夹金山|局部打光了/.test(t))
      return "cluster:long-march-90";
    if (/国家癌症中心公布发病前五|胃癌与食管癌跌出发病前五/.test(t))
      return "cluster:cancer-top5-2026";
    if (/医保个人账户跨省共济|医保钱包2\.0/.test(t))
      return "cluster:yibao-wallet";
    if (/华为带火阔直板|阔直板/.test(t))
      return "cluster:huawei-wide-bar";
    if (/仙宾礁|美舰冲闯|美舰首次在仙宾礁|菲媒：若驱逐中国大使/.test(t))
      return "cluster:sabina-shoal-2026";
    if (/前三季度中国经济|中国经济“成绩单”|前三季度国内生产总值/.test(t))
      return "cluster:china-economy-q3";
    if (/屍皮針|尸皮针|elravie re2o/i.test(t))
      return "cluster:hk-corpse-filler";
    if (/商务部回应.?美方制裁中国5家|美方制裁中国5家企业/.test(t))
      return "cluster:mofcom-ai-sanctions";
    if (/巴黎聖日耳曼對巴塞隆納|psg vs barcelona|大巴黎4-2|巴黎圣日耳曼4比2巴萨|巴黎圣日耳曼4比2巴萨/.test(t))
      return "cluster:ucl-psg-barca";
    if (/曼城對aek|曼城对aek|man city vs aek/i.test(t))
      return "cluster:ucl-city-aek";
    if (/liverpool vs villarreal/i.test(t))
      return "cluster:ucl-liverpool-villarreal";
    if (/詹姆斯76人|尼克對76人|knicks vs 76ers|乔治凯尔特人|活塞22分逆转|\bnba直播\b|\bnba線上看\b|^nba$/.test(t))
      return "cluster:nba-open-2026";
    if (/理想汽车发布电池保障|连山电池|科技新一谈理想汽车电池/.test(t))
      return "cluster:li-auto-battery";
    if (/DeepSeek全面开源DeepInfer|DeepSeek每卡每小时|曝DeepSeek今年底用华为升腾/.test(t))
      return "cluster:deepseek-infer";
    if (/宁德时代三季报|科技新一说宁德时代利润/.test(t))
      return "cluster:catl-q3";
    if (/SpaceX三季度业绩|SpaceX特斯拉成立委员会讨论合并/i.test(t))
      return "cluster:spacex-q3";
    if (/广东人.“最不爱接电话”|广东人最不爱接电话/.test(t))
      return "cluster:gd-phone-scam";
    if (/钟南山不老秘诀/.test(t))
      return "cluster:zhong-nanshan";
    if (/樊振东发文抵制偷拍/.test(t))
      return "cluster:fan-zhendong";
    if (/油车电车10年成本账/.test(t))
      return "cluster:ev-ice-cost";
    if (/德国盾构机卖印度/.test(t))
      return "cluster:tbm-india";
    if (/国家数据集团成立/.test(t))
      return "cluster:national-data-group";
    if (/微信聊天记录才能当证据/.test(t))
      return "cluster:wechat-evidence";
    if (/完美恋人.?背后的陷阱/.test(t))
      return "cluster:romance-scam-ai";
    if (/西太平洋战鼓|中美日排兵布阵/.test(t))
      return "cluster:keen-sword-2026";
    if (/工信部称确有部分车企产品验证|汽车可靠性测试验证不低于3万公里/.test(t))
      return "cluster:auto-rush-rules";
    if (/比亚迪第二代海鸥/.test(t))
      return "cluster:byd-seagull2";
    if (/问界计划明年秋季进入欧洲/.test(t))
      return "cluster:aito-seres";
    if (/世界乱成一锅粥.?中国安心过日子/.test(t))
      return "cluster:world-chaos-china";
    if (/OLED触屏版Mac价格/.test(t))
      return "cluster:mac-oled";
    if (/黄仁勋称看到德国落后/.test(t))
      return "cluster:nvidia-huang";
    if (/蔡天凤前公公买绞肉机/.test(t))
      return "cluster:nancy-kwan";
    if (/趙心童遭逆转|赵心童遭逆转/.test(t))
      return "cluster:zhao-xintong";
    if (/最强厄尔尼诺|赤道太平洋由绿变蓝/.test(t))
      return "cluster:elnino-2026";
    if (/法國|法国示威|法国多城|法国骚乱|法国多地宵禁|中国驻米兰|情侣无视火焰|欧洲多国爆发示威|马克龙就法国抗议|马克龙谴责暴力|动乱之际马克龙|法国乱成一锅粥|法国将部署军队/.test(t))
      return "cluster:france-protests-2026";
    if (/把黄旗海保护好|总书记为何关注这项新基建|黄旗海/.test(t))
      return "cluster:xi-ulanchab-compute";
    if (/C罗主动承认|葡萄牙足协宣布禁赛C罗|C罗禁赛30天|C罗致电葡足协|C罗遭葡萄牙足协/.test(t))
      return "cluster:ronaldo-ban";
    if (/全\s*紅\s*嬋|全红婵/.test(t)) return "cluster:quan-hongchan";
    if (/蒙古国草原大火|蒙古国草原火灾/.test(t)) return "cluster:mongolia-grassfire";
    if (/世界最轻无线介观显微镜|清华研发最小超级显微镜|airscope/i.test(t))
      return "cluster:airscope-microscope";
    if (/苹果本月第2场发布会|苹果这场发布会有哪些新品/.test(t))
      return "cluster:apple-oct-event2";
    if (/张雪.*电摩/.test(t)) return "cluster:zhangxue-emoto";
    if (/医保钱包/.test(t)) return "cluster:yibao-wallet";
    if (/成都游客觉得香港/.test(t)) return "cluster:chengdu-hk-rules";
    if (/^金正恩$|kim jong un/.test(t)) return "cluster:kim-jong-un";
    if (/圆通深夜致歉|圆通浙江省区/.test(t)) return "cluster:yto-apology";
    if (/小天才手表/.test(t)) return "cluster:xiaotiancai-watch";
    if (/^01$|共濟會/.test(t)) return "cluster:hk01-freemasonry";
    if (/读懂中国经济的韧性|六个字读懂中国经济/.test(t)) return "cluster:china-economy-q3";
    if (/旭日旗/.test(t)) return "cluster:rising-sun-flag";
    if (/钓鱼式举报|不能惯着钓鱼/.test(t)) return "cluster:fishing-whistleblow";
    if (/美日今起联合演习/.test(t)) return "cluster:keen-sword-2026";
    if (/统筹区域发展|token之都|从“薯都”/.test(t)) return "cluster:ulanchab-tokens";
    if (/^金$|^货币$/.test(t)) return "cluster:gold-price";
    if (/\btyphoon\b/.test(t)) return "cluster:hk-storm";
    if (/本西蒙斯|ben simmons/i.test(t)) return "cluster:ben-simmons";
    if (/A股调整/.test(t)) return "cluster:a-share-selloff";
    if (/iPhone\s*Duo|iphone duo|苹果内屏磨砂膜|苹果折叠屏首批体验|苹果多门店大排长龙/i.test(t))
      return "cluster:iphone-duo";
    if (/货轮沉没.*iphone|泡水iphone|iphone漂浮/i.test(t)) return "cluster:hormuz";
    if (/吴越.*花姐|吴越质问|伪造演员吴越|打击AI假冒/i.test(t)) return "cluster:ai-fraud-wu-yue";
    if (/广交会/i.test(t)) return "cluster:canton-fair-140";
    if (/皇崗口岸|皇岗口岸/i.test(t)) return "cluster:hk-border";
    if (/梅艷芳|梅艳芳/i.test(t)) return "cluster:anita-mui-ashes";
    if (/高市政权|高市早苗|靖国神社/i.test(t)) return "cluster:takaichi-mfa";
    if (/银发经济|銀髮經濟/i.test(t)) return "cluster:silver-economy";
    if (/^tesla$|特斯拉飞行|特斯拉市值|马斯克飞行|特斯拉roadster|tesla roadster|花33.2万订特斯拉|当你买了新款特斯拉|特斯拉新车内部|韩国半导体工程师指控特斯拉|特斯拉飞行跑车/i.test(t))
      return "cluster:tesla-roadster-fly";
    if (/居者有其屋/i.test(t)) return "cluster:hos-2025";
    if (/陳奕迅|陈奕迅/i.test(t)) return "cluster:eason-concert";
    if (/重陽節|重阳节|今又重阳/i.test(t)) return "cluster:chongyang-2026";
    if (/总书记心系万里绿色长城|绿色长城/i.test(t)) return "cluster:green-great-wall";
    if (/AB型血|CisAB|AB型爸和A型妈/i.test(t)) return "cluster:sz-cisab";
    if (/今冬我国大部大概率是暖冬|暖冬/i.test(t)) return "cluster:warm-winter-2026";
    if (/英国拒对中国车加税/i.test(t)) return "cluster:uk-china-car-tariff";
    if (/央国企招聘全是骗局|这类央国企招聘/i.test(t)) return "cluster:soe-job-scam";
    if (/电影院玩法持续|电影院多样化经营/i.test(t)) return "cluster:cinema-policy";
    if (/机器人出口暴增|南山机器人谷/i.test(t)) return "cluster:sz-robot-export";
    if (/2700元搞死一家店铺/i.test(t)) return "cluster:shop-review-racket";
    if (/蔷琵|薔\s*琵/i.test(t)) return "cluster:hk-storm";
    if (/黄牛票/i.test(t)) return "cluster:scalper-tickets";
    if (/公交转型|大车退场/i.test(t)) return "cluster:bus-downsize";
    if (/直升高中/i.test(t)) return "cluster:direct-high-school";
    if (/中国户外运动为什么这么火/i.test(t)) return "cluster:outdoor-sports";
    if (/国际乒联回应来自中国的举报信/i.test(t)) return "cluster:ittf-letter";
    if (/吴越发声AI诈骗|AI诈骗太恶劣/i.test(t)) return "cluster:ai-fraud-wu-yue";
    if (/深圳全市全天禁鸣喇叭|全市全天禁鸣喇叭/i.test(t)) return "cluster:sz-horn-ban";
    if (/美科技股惊天大逆转|美科技股一夜反转/i.test(t)) return "cluster:us-tech-reversal";
    if (/11月1日起社保缴费|社保缴费有新变化/i.test(t)) return "cluster:social-insurance-nov";
    if (/总书记强调这个关键词|坚定实施健康优先|预防是最经济/i.test(t))
      return "cluster:health-first-15th";
    if (/又一个千万人口大市|佛山计划到2030|佛山市公安局发布户口/i.test(t))
      return "cluster:foshan-10m";
    if (/粤芯半导体|台积电看不上的生意跑出了千亿/i.test(t)) return "cluster:yuexin-semi";
    if (/北上广深楼市新政全部落地/i.test(t)) return "cluster:tier1-home-sales";
    if (/佳\s*宝\s*食品|佳\s*寶\s*食品|kai ?bo/i.test(t)) return "cluster:kai-bo";
    if (/九頭鳥米線|九头鸟米线/i.test(t)) return "cluster:nine-head-bird";
    if (/臺日電梯|台日電梯|台日电梯/i.test(t)) return "cluster:taizoom-lifts";
    if (/中央援港應急醫院|中央援港应急医院/i.test(t)) return "cluster:cgaeh";
    if (/中国外贸何以/i.test(t)) return "cluster:cn-trade-sprint";
    if (/全球智能手机出货量暴跌/i.test(t)) return "cluster:phone-shipments";
    if (/马斯克称中国将生产大量内存|马斯克为何关注中国内存|中国内存突破让韩国/i.test(t))
      return "cluster:cn-memory-musk";
    if (/中建七局拖欠农民工工资/i.test(t)) return "cluster:cscec7-wages";
    if (/iPhone Duo由中国独家制造|库克连连点赞爱奇艺Duo|库克称非常期待iPhoneDuo/i.test(t))
      return "cluster:iphone-duo";
    if (/进出口商品交易会|广交会|第140届中国进出口/i.test(t)) return "cluster:canton-fair-140";
    if (/绿泡泡|红果果|绿泡泡对标红果|微信上线绿泡泡/i.test(t)) return "cluster:wechat-green-drama";
    if (/国行iPhone接入通义|通义千问|苹果国行AI有望12月/i.test(t)) return "cluster:iphone-tongyi-ai";
    if (/美AI科技股暴跌|日韩股市跌到刹不住车|美股科技题材全线下挫|\bkospi\b|美股科技股大跌|美股收盘：spacex|^美股$|a股 科技股/i.test(t))
      return "cluster:ai-tech-selloff";
    if (/21小时23分|第一个中国人上太空|杨利伟首飞|23年前的今天.*太空|神州五号|神舟五号|100秒回顾神州/i.test(t))
      return "cluster:yang-liwei-23y";
    if (/香港香烟包装/i.test(t)) return "cluster:hk-cigarette-pack";
    if (/周生生.*香港|香港门店发生珠宝劫案/i.test(t)) return "cluster:chow-sang-sang-taipo";
    if (/女子小区坠井|广州增城.*坠井/i.test(t)) return "cluster:gz-zengcheng-well";
    if (/王毅会见拉夫罗夫/i.test(t)) return "cluster:wang-yi-lavrov";
    if (/看病请人陪|陪诊服务/i.test(t)) return "cluster:escort-care-gb";
    if (/把保障人民健康融入各项政策/i.test(t)) return "cluster:health-in-all-policies";
    if (/今年双11告别算数题/i.test(t)) return "cluster:double11-pricing";
    if (/办退休只需一张身份证|退休一件事|退休预服务/i.test(t)) return "cluster:retire-id-card";
    if (/champions league|uefa champions league|man city vs psg|曼城2比4巴黎|大巴黎终结曼城/i.test(t))
      return "cluster:ucl-psg-mancity";
    if (/roma vs real madrid|皇马7分43秒|皇马1.3亿巨星/i.test(t)) return "cluster:ucl-roma-madrid";
    if (/洪金寶|洪金宝/i.test(t)) return "cluster:sammo-hung";
    if (/藍田站|蓝田站|kwun tong line|藍田.*火警/i.test(t)) return "cluster:lam-tin-mtr";
    if (/黄奇帆|黃奇帆/i.test(t)) return "cluster:huang-qifan";
    if (/apple homeview|苹果发布HomeView|苹果正式进军智能家居|苹果发布3款新品|苹果 智能家居|苹果智能家居|苹果发布会|苹果又一波新品|^apple$/i.test(t))
      return "cluster:apple-homeview";
    if (/Gemini ?4|谷歌发布Gemini4/i.test(t)) return "cluster:gemini-4";
    if (/习近平同博茨瓦纳|中多命运共同体|博科会谈/i.test(t)) return "cluster:xi-botswana";
    if (/馬德里競技對曼聯|马德里竞技对曼联|atlético vs man utd|曼联利马|manchester united/i.test(t))
      return "cluster:ucl-atletico-utd";
    if (/赛力斯起诉AI造谣|问界者索赔百万/i.test(t)) return "cluster:seres-aito-rumour";
    if (/尊界V800|懂车帝 尊界|尊界检测|尊界汽车回应制动|尊界公布检测|尊界销售将与用户|懂车帝封存三辆尊界|懂车帝测试人回应尊界|懂车帝辟谣被立案|知情人回应尊界V800/i.test(t))
      return "cluster:luxeed-v800-brake";
    if (/電壓驟降|电压骤降|慈雲山/i.test(t)) return "cluster:tsz-wan-shan-voltage";
    if (/微信上线绿泡泡/i.test(t)) return "cluster:wechat-green-drama";
    if (/老干妈陶华碧用AI|老干妈用AI替代/i.test(t)) return "cluster:laoganma-ai";
    if (/台退役中将|中国必将统一/i.test(t)) return "cluster:tw-reunification";
    if (/奥利塞扔球|維京對拜仁|维京对拜仁/i.test(t)) return "cluster:ucl-olise-red";
    if (/深圳宝安一人行道/i.test(t)) return "cluster:sz-baoan-sidewalk";
    if (/居\s*屋\s*2025|居屋2025/i.test(t)) return "cluster:hos-2025";
    if (/銀髮\s*經濟|银发经济/i.test(t)) return "cluster:silver-economy";
    if (/尊界|韩路谈尊界|^懂车帝$/i.test(t) && /踏板|制动|v800|汽研|三问|^尊界$|^懂车帝$|升级方案/i.test(t))
      return "cluster:luxeed-v800-brake";
    if (/国考|2027国考|2027年度国考/i.test(t)) return "cluster:guokao-2027";
    if (/珠海航展|空军一批成熟主战|首次开放海上展区/i.test(t))
      return "cluster:zhuhai-airshow";
    if (/新皇崗口岸|新皇岗口岸/i.test(t)) return "cluster:hk-border";
    if (/利物浦對曼城|liverpool vs man city/i.test(t))
      return "cluster:liverpool-mancity";
    if (/土特产|金扁担/i.test(t)) return "cluster:specialty-agri-15th";
    if (/29万亿应收账款|应收账款该怎么清欠/i.test(t))
      return "cluster:receivables-29tn";
    if (/陌生电话先沉默|国安部提醒/i.test(t)) return "cluster:mss-silence";
    if (/又一.“中国造”全球爆单|深圳税则.*机器人/i.test(t))
      return "cluster:sz-robot-export";
    if (/俄乌能源停火/i.test(t)) return "cluster:trump-energy-ceasefire";
    if (/蔡堅|蔡坚/i.test(t)) return "cluster:choi-kin";
    if (/^adidas$/i.test(t)) return "cluster:adidas-hk";
    if (/rj mitte|绝命毒师.*儿子|老白儿子/i.test(t)) return "cluster:rj-mitte";
    if (/天眼核心区|住酒店可进天眼|中国科学院通报付费进天眼/i.test(t))
      return "cluster:fast-hotel";
    if (/韩股|韩国股市遭遇外资|韩股直线跳水/i.test(t)) return "cluster:kr-stocks";
    if (/两款燃油车重回销量|9月销量前10有8款电车/i.test(t))
      return "cluster:sep-auto-sales";
    if (/DeepSeek或下场做机器人/i.test(t)) return "cluster:deepseek-robot";
    if (/领克10翻下/i.test(t)) return "cluster:lynk-cliff";
    if (/C罗和马宁|马宁亚冠/i.test(t)) return "cluster:ronaldo-ma-ning";
    if (/卢伟国|盧偉國|余仲欣/i.test(t)) return "cluster:lo-wai-kwok-wedding";
    if (/梅艳芳|梅艷芳|名人骨灰被盗|骨灰盗窃案/i.test(t))
      return "cluster:anita-mui-ashes";
    if (/施永青/i.test(t)) return "cluster:shih-wing-ching-condom";
    if (/林詩棟|林诗栋/i.test(t)) return "cluster:lin-shidong";
    if (/曼聯對熱刺|曼联.*热刺|premier league/i.test(t))
      return "cluster:epl-manutd-spurs";
    if (/^arsenal$|^阿仙奴$/i.test(t)) return "cluster:arsenal-leeds";
    if (/切爾西對伯恩茅斯|chelsea vs bournemouth/i.test(t))
      return "cluster:chelsea-bournemouth";
    if (/^西甲$|^la liga$/i.test(t)) return "cluster:la-liga";
    if (/利雅得|沙特.*机场|沙特首都机场|胡塞武装犯下|美国有可能加入沙特|美强烈谴责对沙特|驻沙特大使馆|中国旅客：在机场/i.test(t))
      return "cluster:riyadh-airport";
    if (/台湾民众.*统一|台北街头高喊/i.test(t)) return "cluster:tw-reunification";
    if (/公积金/i.test(t)) return "cluster:housing-fund";
    if (/华为整体成本涨了1400|华为也扛不住了|余承东：不得不涨价|余承东回应内存压力/i.test(t))
      return "cluster:huawei-memory-price";
    if (/李兆熊/i.test(t)) return "cluster:lee-siu-hung";
    if (/單車節/i.test(t)) return "cluster:hk-cyclothon";
    if (/以创新赢未来|新质生产力/i.test(t)) return "cluster:nqp-opinions";
    if (/郑钦文|鄭欽文/i.test(t)) return "cluster:zheng-qinwen-china-open";
    if (/四部门终结速成车|速成车乱象|车企跟风推新拟迎严管|汽车不得夸大宣传/i.test(t))
      return "cluster:auto-rush-rules";
    if (/袁文杰|袁文傑/i.test(t)) return "cluster:vincent-wan";
    if (/雅思考试取消/i.test(t)) return "cluster:ielts-cancel";
    if (/人社部：全面推进|未来五年推进就业|退休预服务/i.test(t))
      return "cluster:mohrss-15th";
    if (/特朗普：建议乌克兰|泽连斯基最凶险|泽连斯基与多个欧洲/i.test(t))
      return "cluster:trump-zelensky";
    if (/在曼谷失联|泰国警方回应大概率|两名中国男子国庆赴泰/i.test(t))
      return "cluster:thailand-missing";
    if (/AI把数学干废了/i.test(t)) return "cluster:ai-math";
    if (/香港公務員事務|楊何蓓/i.test(t)) return "cluster:yeung-ho-pui-yan";
    if (/david silva|大衛施華|大衞施華|至尊沙田/i.test(t))
      return "cluster:david-silva-sha-tin";
    if (/吳卓羲|张曦雯|張曦雯|璀璨之城/i.test(t)) return "cluster:ron-ng-drama";
    if (/周啟豪|周启豪/i.test(t)) return "cluster:wtt-zhou-qihao";
    if (/安達臣|安德臣道|长实首置|長實首置/i.test(t)) return "cluster:anderson-road";
    if (/萬寧88|万宁88/i.test(t)) return "cluster:mannings-88";
    if (/嚴秉泉|严秉泉/i.test(t)) return "cluster:yim-ping-chuen";
    if (/郭晶晶|霍启刚：特别骄傲|岭南大学荣誉院士/i.test(t))
      return "cluster:guo-jingjing-lingnan";
    if (/花开宫宴|佛山.*食源性疾病|广东佛山：发生食源性/i.test(t))
      return "cluster:foshan-foodborne";
    if (/3000万黄金|黄金变30公斤柔顺剂/i.test(t)) return "cluster:kt-gold-swap";
    if (/广州南站|全国最忙高铁站/i.test(t)) return "cluster:gz-south-station";
    if (/创业板指|北证50|^A股$/i.test(t)) return "cluster:a-share-selloff";
    if (/国际油价深夜大涨/i.test(t)) return "cluster:oil-overnight";
    if (/GPT-?6\.1 Sol|OpenAI发布可交互|GPT6推出智能交互|GPT6付费版Sol|OpenAI推出GPT-6\.1/i.test(t))
      return "cluster:gpt6-sol";
    if (/庞清方/i.test(t)) return "cluster:pang-qingfang-ice";
    if (/金与正/i.test(t)) return "cluster:kim-yo-jong-border";
    if (/周星驰退出内地影院/i.test(t)) return "cluster:stephen-chow-cinemas";
    if (/高市早苗/i.test(t)) return "cluster:takaichi-mfa";
    if (/仁爱礁|菲方转运一名伤员|中方允许菲方转运/i.test(t))
      return "cluster:second-thomas-shoal";
    if (/探索浩瀚宇宙|发展航天事业/i.test(t)) return "cluster:cn-space-70";
    if (/China Haul|老外.*行李箱来中国|“老外”人均三个行李箱/i.test(t))
      return "cluster:china-haul";
    if (/刚果.*撤离|中使馆提醒：中国公民尽快撤离/i.test(t))
      return "cluster:drc-evacuate";
    if (/小米17Ultra/i.test(t)) return "cluster:xiaomi-17ultra";
    if (/苹果欢迎回家发布会/i.test(t)) return "cluster:apple-welcome-home";
    if (/东山精密|光芯片采购限制/i.test(t)) return "cluster:dsbj-optical";
    if (/伯特利|岚图董事长卢放|懂车帝尊界|懂车帝不认同极端|尊界V800 速成车|尊界V800 车主|尊界V800车主自测/i.test(t))
      return "cluster:luxeed-v800-brake";
    if (/無綫集團|无线集团/i.test(t)) return "cluster:tvb-group";
    if (/衛蘭演唱會|janice 演唱會|^衛蘭$/i.test(t)) return "cluster:janice-vidal-concert";
    if (/富泰邨|屯門女童/i.test(t)) return "cluster:futai-estate-girl";
    if (/楊何蓓/i.test(t)) return "cluster:yeung-ho-pui-yan";
    if (/安\s*柏\s*苑|安柏苑/i.test(t)) return "cluster:on-pak-court";
    if (/尊界V800|尊界 懂车帝|懂车帝 脚力|刹车踏板国标|刹车踏板支架/i.test(t))
      return "cluster:luxeed-v800-brake";
    if (/彭玉去世|彭玉/i.test(t)) return "cluster:peng-yu-obit";
    if (/粤J2888T/i.test(t)) return "cluster:yuej-2888t";
    if (/OpenAI全面上线GPT-?6|OpenAI全面上线GPT6|\bchatgpt\b/i.test(t))
      return "cluster:gpt6-oct8";
    if (/核光钟/i.test(t)) return "cluster:nuclear-optical-clock";
    if (/余承东.*霍英东|霍英东集团总裁交车/i.test(t)) return "cluster:yu-fok-delivery";
    if (/华强北内存/i.test(t)) return "cluster:huaqiangbei-ram";
    if (/高通买下华为部分美国专利/i.test(t)) return "cluster:qualcomm-huawei-patent";
    if (/^寒露$|今日寒露|寒露是第1个|寒露 贴秋膘|用AI打开寒露/i.test(t))
      return "cluster:hanlu-2026";
    if (/国庆高速免费最后1分钟|男子最后1分钟卡点下高速|卡点下高速/i.test(t))
      return "cluster:nday-highway-cutoff";
    if (/白俄罗斯女歌手在缅甸|王星4天被卖|缅北明家|小四爷 缅北|网红小四爷/i.test(t))
      return "cluster:myanmar-scam-cctv";
    if (/金镯子断货|金银再度直线跳水/i.test(t)) return "cluster:gold-price";
    if (/多家在港中资券商/i.test(t)) return "cluster:hk-broker-accounts";
    if (/央行将开展12000亿/i.test(t)) return "cluster:pboc-oro";
    if (/新能源汽车.“续航焦虑”|新能源车辆出行占比|中国新能源跑出四个/i.test(t))
      return "cluster:china-nev";
    if (/中国为什么一定要搞航天|从太空行李箱看中国航天|中国航天把路修到/i.test(t))
      return "cluster:cn-space-70";
    if (/余承东称国内正研发EUV/i.test(t)) return "cluster:huawei-euv";
    if (/幸福都是奋斗出来的|总书记谈家国同心/i.test(t)) return "cluster:xi-strive";
    if (/小米澎程首月|雷军谈小米澎程/i.test(t)) return "cluster:xiaomi-pengcheng";
    if (/俄罗斯鼠疫|俄向世卫通报不明原因肺炎|俄罗斯不明病因肺炎|俄罗斯现不明原因肺炎|^鼠疫$|鼠疫与新冠/i.test(t))
      return "cluster:russia-plague";
    if (/argentina vs benin|^argentina$|^阿根廷$|阿根廷队长完美谢幕|阿根廷國家足球隊|阿根廷踢家足球隊|C罗回应阿根廷队长/i.test(t))
      return "cluster:arg-benin-messi";
    if (/何\s*麥|何麥/i.test(t)) return "cluster:mark-houghton";
    if (/劉澤星|刘泽星/i.test(t)) return "cluster:lau-chak-sing";
    if (/吴奇隆/i.test(t)) return "cluster:wu-qilong-flag";
    if (/卡点下高速|别为省钱冒险卡点|千万别卡点下高速/i.test(t))
      return "cluster:nday-highway-cutoff";
    if (/高速上堵成腊肠|提前返程游客称高速堵成停车场|国庆返程高峰来了/i.test(t))
      return "cluster:nday-return-jam";
    if (/大国工程重器/i.test(t)) return "cluster:mega-projects";
    if (/C罗重磅声明|C罗自请重罚|C罗公开离开国家队|C罗表态热苏斯|莫德里奇回应C罗/i.test(t))
      return "cluster:ronaldo-squad";
    if (/诺贝尔物理学|冰立方中微子|幽灵粒子|南极深冰里捕获|为啥今年的诺贝尔物理学|诺奖评委解密中微子/i.test(t))
      return "cluster:nobel-physics-2026";
    if (/缅北赚钱|缅北白家|16条人命|白俄女模特|白俄罗斯模特被诱骗|缅北电诈团伙窝点/i.test(t))
      return "cluster:myanmar-scam-cctv";
    if (/华为也扛不住了|余承东：不得不涨价|余承东回应内存压力/i.test(t))
      return "cluster:huawei-memory-price";
    if (/余承东称考虑把鸿蒙推向全球/i.test(t)) return "cluster:harmonyos-global";
    if (/一粥麵|一\s*粥\s*麵/i.test(t)) return "cluster:super-super";
    if (/hkexpress|hk express/i.test(t)) return "cluster:hk-express";
    if (/SpaceX拟斥400亿美元购买英伟达/i.test(t)) return "cluster:spacex-nvidia";
    if (/高通回应与华为达成专利/i.test(t)) return "cluster:qualcomm-huawei-patent";
    if (/国内航线燃油附加费/i.test(t)) return "cluster:fuel-surcharge";
    if (/向新图强|创新潮涌神州大地/i.test(t)) return "cluster:innovation-15th";
    if (/只要在导弹射程内/i.test(t)) return "cluster:zunyi-destroyer";
    if (/克羅埃西亞對西班牙|croatia vs spain/i.test(t)) return "cluster:cro-esp";
    if (/法國對比利時|france vs belgium/i.test(t)) return "cluster:fra-bel";
    if (/england vs czechia/i.test(t)) return "cluster:eng-cze";
    if (/劉松仁|刘松仁/i.test(t)) return "cluster:damian-lau";
    if (/夏竹欣/i.test(t)) return "cluster:ha-chuk-yan";
    if (/邓萃雯|鄧萃雯/i.test(t)) return "cluster:sheren-tang";
    if (/黄百鸣|黃百鳴/i.test(t)) return "cluster:wong-pak-ming";
    if (/租者置其屋/i.test(t)) return "cluster:tps";
    if (/clockenflap/i.test(t)) return "cluster:clockenflap";
    if (/逃票/i.test(t)) return "cluster:fare-evasion";
    if (/^乒乓\s*球$|^乒乓球$/i.test(t)) return "cluster:table-tennis";
    if (/杨利伟透露我国月球|中国空间站将成开放/i.test(t)) return "cluster:cms-open-lab";
    if (/蔡康永|零跑汽车下线蔡康永|大量网友抵制蔡康永/i.test(t)) return "cluster:kevin-tsai-leapmotor";
    if (/超10万份孕妇血样|孕妇血样被偷运/i.test(t)) return "cluster:pregnant-blood-smuggle";
    if (/^天文台$|香港天文台|天文台時間|\bhko\b|hk observatory/i.test(t))
      return "cluster:hk-observatory";
    if (/日本罕见1天3次强烈抗议|高市早苗称已向美国提出强烈抗议|日本197人专案组|驻日美士兵|驻冲绳美军/i.test(t))
      return "cluster:japan-us-okinawa";
    if (/邓紫棋演唱会大屏|邓紫棋.*深圳/i.test(t)) return "cluster:gem-sz-concert";
    if (/75岁王石|深石城市更新|再造一个.“万科”/i.test(t)) return "cluster:wangshi-sz";
    if (/格力技工学校|董明珠担任校长/i.test(t)) return "cluster:gree-zhuhai-school";
    if (/深圳无人驾驶网约车/i.test(t)) return "cluster:sz-robotaxi";
    if (/民进党用高压水炮|云林舰|金沙号/i.test(t)) return "cluster:dpp-water-cannon";
    if (/全国客流持续高位|国庆出行警惕票务诈骗/i.test(t)) return "cluster:nday-travel-2026";
    if (/因为国 所以潮|怀爱国之心立报国之志/i.test(t)) return "cluster:nday-guochao";
    if (/中国正在织六张超级大网/i.test(t)) return "cluster:six-super-networks";
    if (/缅北电诈/i.test(t)) return "cluster:myanmar-scam-cctv";
    if (/^muse狂飙|muse狂飙 龙虾退潮/i.test(t)) return "cluster:meta-muse";
    if (/高铁座椅|HPV感染重灾区|担心高铁座椅/i.test(t)) return "cluster:hsr-seat-hpv";
    if (/八分饱.*新能源|新能源车.*八分饱/i.test(t)) return "cluster:ev-charge-holiday";
    if (/明厨亮灶/i.test(t)) return "cluster:waimai-kitchen-fake";
    if (/portugal vs norway|葡萄牙2比1挪威|詹俊称葡萄牙/i.test(t))
      return "cluster:por-nor";
    if (/六合彩|mark six/i.test(t)) return "cluster:mark-six";
    if (/零跑汽车|leapmotor/i.test(t)) return "cluster:kevin-tsai-leapmotor";
    if (/于子迪|亚运女子mvp/i.test(t)) return "cluster:yu-zidi-mvp";
    if (/李昊：无所谓|安东尼奥：这一代|乌兹别克球员扔李昊|男足.*铜/i.test(t))
      return "cluster:ag-football-2026";
    if (/^f1$|f1 線上直播|f1直播/i.test(t)) return "cluster:f1";
    if (/^湯怡$|^汤怡$/i.test(t)) return "cluster:tong-yi";
    if (/蔡天凤|蔡天鳳|林锦岐当面烧毁沈嘉兰/i.test(t)) return "cluster:nancy-kwan";
    if (/黄泽林|黃澤林|吴易昺|吳易昺|coleman wong|亞運網球/i.test(t)) return "cluster:coleman-wong";
    if (/克羅埃西亞對英格蘭|克罗地亚0比7英格兰|croatia vs england|莫德里奇称首次感到羞愧|0比7惨败 莫德里奇/i.test(t))
      return "cluster:cro-eng-7-0";
    if (/西班牙對捷克|spain vs czechia/i.test(t)) return "cluster:esp-cze";
    if (/東張西望|东张西望/i.test(t)) return "cluster:tvb-scoop";
    if (/苹果将为受影响用户免费更换新机|苹果手机突发网络故障|苹果回应iPhone18ProMax故障|美版iPhone18ProMax/i.test(t))
      return "cluster:iphone18-signal";
    if (/李飞飞称十年后只剩两类劳动/i.test(t)) return "cluster:li-feifei-labor";
    if (/argentina vs burkina faso|阿根廷7比0布基纳法索/i.test(t)) return "cluster:arg-bfa";
    if (/東盟盃|东盟盃|東盟志|香港對柬埔寨/i.test(t)) return "cluster:asean-cup-hk";
    if (/胆固醇/i.test(t)) return "cluster:cholesterol";
    if (/外傭最低工資|外佣最低工资/i.test(t)) return "cluster:fdh-wage";
    if (/一国两制.?台湾方案|解放军报评论员：推进祖国统一/i.test(t))
      return "cluster:one-country-two-systems-tw";
    if (/古树新翠|总书记心中的家与国/i.test(t)) return "cluster:xi-ancient-trees";
    if (/男足亚运摘铜|国足摘铜|张玉宁在赛后冲突|亚运会男足颁奖礼韩国国旗|韩国网友不满亚运夺金免兵役/i.test(t))
      return "cluster:ag-football-2026";
    if (/用九宫格打开亚运|亚运会最有价值运动员|闭幕式中国旗手 毕焜|亚运会夺奖牌回家|张继科复刻王楚钦/i.test(t))
      return "cluster:asian-games-2026";
    if (/中方回应“美方批星巴克在新疆|中方回应是否延长.“喀秋莎”/i.test(t))
      return "cluster:mfa-oct4";
    if (/中俄白等八国超4.7万人集结大练兵/i.test(t)) return "cluster:cn-ru-drill";
    if (/全球债市拉响警报/i.test(t)) return "cluster:global-bonds";
    if (/WTT中国大满贯/i.test(t)) return "cluster:wtt-china";
    if (/台积电或与马斯克/i.test(t)) return "cluster:tsmc-musk";
    if (/12家上市车企前三季度/i.test(t)) return "cluster:auto-q3";
    if (/DeepSeek更新后被指变冷漠|DeepSeek评论区啊对对对/i.test(t)) return "cluster:deepseek-cold";
    if (/雷军回应假期安排|雷军回应小米VisionGT/i.test(t)) return "cluster:leijun-holiday";
    if (/男子高速开智驾睡着|司机被拍到高速开智驾睡着/i.test(t)) return "cluster:adas-asleep";
    if (/新能源电车还有多少想象空间|纯电车主称增程车应让出充电桩|服务区闪充变慢充|科技新一谈服务区电车排队充电|增程车主称理解高速充电80%离场|专家发表3分钟充电80%|国庆高速公路2天充电量/i.test(t))
      return "cluster:ev-charge-holiday";
    if (/华为赛力斯|问界二手车|二手车商否认问界/i.test(t)) return "cluster:aito-seres";
    if (/七国集团将释放|美法德英意日加7国/i.test(t)) return "cluster:g7-oil";
    if (/国足争亚运|中国男足争亚运|邵佳一|董路.?国足|国足首发身价|国足没找回信心|韩媒：中国男足|有球员还想着联赛/i.test(t))
      return "cluster:team-china-football";
    if (/迈步新征程|万里边关|多国点亮.?中国红/i.test(t)) return "cluster:nday-77";
    if (/新能源车 假日充电|跑4个服务区排队|1780万辆新能源车|高速充电充至80%|鼓励新能源车主充电/i.test(t))
      return "cluster:ev-charge-holiday";
    if (/Mate90|杨长顺拆解华为Mate90|央视赞Mate90/i.test(t)) return "cluster:huawei-mate90";
    if (/東北季風|东北季风|天文台|^weather$|weather tomorrow|明天的天氣|\bhko\b/i.test(t))
      return "cluster:hk-observatory";
    if (/國慶煙花|国庆烟花/i.test(t)) return "cluster:hk-nday-fireworks";
    if (/國慶優惠|国庆优惠/i.test(t)) return "cluster:hk-nday-deals";
    if (/簡約.?公.?屋|简约.?公.?屋/i.test(t)) return "cluster:hk-lph";
    if (/^惠\s*康$|^惠康$/i.test(t)) return "cluster:wellcome";
    if (/11 skies/i.test(t)) return "cluster:11-skies";
    if (/房贷贴息|公积金贷款只能二选一|购房贴息/i.test(t))
      return "cluster:mortgage-subsidy-2026";
    if (/银鳕鱼|盒马银鳕鱼/i.test(t)) return "cluster:cod-mercury";
    if (/歌唱祖国|跟着习近平总书记一起唱/i.test(t)) return "cluster:nday-sing";
    if (/恒安两创始人|心相印/i.test(t)) return "cluster:hengan-founder";
    if (/许鞍华|第一炉香/i.test(t)) return "cluster:ann-hui";
    if (/DeepSeek开源.*昇腾|DeepSeek开源华为/i.test(t)) return "cluster:deepseek-ascend";
    if (/广东票房领跑|国庆假期首日广东票房/i.test(t)) return "cluster:gd-box-office";
    if (/赵心童/i.test(t)) return "cluster:zhao-xintong-sz";
    if (/一根小钻针|鼎泰高科/i.test(t)) return "cluster:pcb-drill";
    if (/村田晃大|中使馆回应村田/i.test(t)) return "cluster:embassy-tokyo";
    if (/联大三委|中方在联大/i.test(t)) return "cluster:unga-3c";
    if (/国庆假期流动的中国|这一帧的中国很精彩/i.test(t)) return "cluster:nday-travel";
    if (/开国大典上他驾机|我们的飞机不用再飞第二遍/i.test(t))
      return "cluster:nday-airshow";
    if (/丹麥對葡萄牙|denmark vs portugal|葡萄牙4比2丹麦|葡萄牙首次在无C罗|C罗退队|霍伊伦|门德斯回应葡萄牙/i.test(t))
      return "cluster:nations-league";
    if (/日本對厄瓜多/i.test(t)) return "cluster:japan-ecuador";
    if (/argentina vs bolivia/i.test(t)) return "cluster:arg-bolivia";
    if (/华为赛力斯 复合|华为与赛力斯达成新五年/i.test(t)) return "cluster:aito-seres";
    if (/Mate90开售|华为Mate万元旗舰|华为Mate90已有版本缺货/i.test(t))
      return "cluster:huawei-mate90";
    if (/上京东和蒋欣一起买华为Mate/i.test(t)) return "cluster:huawei-mate90";
    if (/华为泡泡玛特/i.test(t)) return "cluster:huawei-popmart";
    if (/iPhoneDuo/i.test(t)) return "cluster:iphone-duo";
    if (/Figure机器人|Figure让退役机器人/i.test(t)) return "cluster:figure-robot";
    if (/高速充电充至80%/i.test(t)) return "cluster:ev-charge-holiday";
    if (/美股光通信芯片/i.test(t)) return "cluster:us-optical-chips";
    if (/皮皮虾梭子蟹/i.test(t)) return "cluster:sz-seafood";
    if (/手机号注销后被免密支付/i.test(t)) return "cluster:gz-silent-pay";
    if (/享界V8/i.test(t)) return "cluster:stels-v8";
    if (/美议员称绝不能让中国AI/i.test(t)) return "cluster:us-china-ai";
    if (/合肥人造太阳/i.test(t)) return "cluster:hefei-east";
    if (/鄧龍威|邓龙威/i.test(t)) return "cluster:tang-lung-wai";
    if (/大灣區航空|大湾区航空/i.test(t)) return "cluster:gba-airlines";
    if (/烈士纪念日|山河永念|念给你听这八个年轻|此刻是他们不曾到达|英魂不朽山河永念/i.test(t))
      return "cluster:martyrs-day-2026";
    if (/三张照片.?见证中美|见证中美关系的刻度/i.test(t)) return "cluster:xi-us-visit";
    if (/买房也有.?国补|购房贴息|房地产迎来史诗级大招/i.test(t))
      return "cluster:mortgage-subsidy-2026";
    if (/空姐跪地道歉|东航回应网传空姐/i.test(t)) return "cluster:mu-kneel";
    if (/世界互联网大会乌镇|2026世界互联网大会/i.test(t)) return "cluster:wuzhen-wic";
    if (/妙瓦底电诈/i.test(t)) return "cluster:myanmar-mw-scam";
    if (/邓亚萍|王楚钦：竞技体育|国乒需要一个内心/i.test(t)) return "cluster:ag-tt-2026";
    if (/GPT6\.1Sol|ChatGPT 智能体平台|ChatGPT智能体/i.test(t)) return "cluster:gpt6-sol";
    if (/这股冷空气到底有多猛|今年下半年最强冷空气/i.test(t)) return "cluster:cold-air-sep";
    if (/10月起.?这些新规将影响/i.test(t)) return "cluster:oct-2026-rules";
    if (/中国海警同日公布/i.test(t)) return "cluster:ccg-taiwan";
    if (/华为外挂.?巨炮/i.test(t)) return "cluster:huawei-cannon-lens";
    if (/丁俊晖连丢两赛点|深圳公开赛/i.test(t)) return "cluster:ding-sz-snooker";
    if (/独居男孩.?母亲|珠海一房东/i.test(t)) return "cluster:zhuhai-tenant-boy";
    if (/明天的天氣|weather tomorrow|^weather$/i.test(t)) return "cluster:hk-weather-tmr";
    if (/擎海|the atlas/i.test(t)) return "cluster:yau-tong-atlas";
    if (/快達票|kkday/i.test(t)) return "cluster:kkday";
    if (/捷克對英格蘭|czechia vs england/i.test(t)) return "cluster:nations-league";
    if (/油价暴跌黄金飙涨|金价跌的有多夸张|金价逼近4200/i.test(t))
      return "cluster:gold-price";
    if (/亚运会今日决出|亚运MVP|^亚运会$/i.test(t)) return "cluster:asian-games-2026";
    if (/AI漫剧要拍真人版/i.test(t)) return "cluster:ai-short-drama";
    if (/华为Mate90|Mate90系列正式定档/i.test(t)) return "cluster:huawei-mate90";
    if (/智界R7售价|智界R7/i.test(t)) return "cluster:aito-r7";
    if (/AMD收购李飞飞|World Labs|李飞飞初创/i.test(t)) return "cluster:amd-worldlabs";
    if (/平平.?福双|美民众热切期待见到/i.test(t)) return "cluster:pandas-atlanta";
    if (/水贝金饰|金饰爆单|金饰降价卖爆/i.test(t)) return "cluster:sz-shuibei-gold";
    if (/应急办大楼传出麻将|深圳一街道办深夜打麻将/i.test(t)) return "cluster:sz-mahjong-street";
    if (/特朗普评价中美元首|日方官员称特朗普表态/i.test(t)) return "cluster:trump-xi-amazing";
    if (/坚定不移贯彻总体国家安全观|更高水平平安中国/i.test(t)) return "cluster:overall-security";
    if (/中疾控：南方流感|南方流感阳性率/i.test(t)) return "cluster:south-flu";
    if (/城市售票網|城市售票网|urbtix/i.test(t)) return "cluster:urbtix";
    if (/^wage$/i.test(t)) return "cluster:hk-wages";
    if (/盧海鵬|卢海鹏/i.test(t)) return "cluster:lo-hoi-pang";
    if (/邵首岩/i.test(t)) return "cluster:shao-shou-yan";
    if (/火车票候补妙招/i.test(t)) return "cluster:12306-waitlist";
    if (/iOS27\.0\.1/i.test(t)) return "cluster:ios27-001";
    if (/Manus2\.0|Manus 2\.0/i.test(t)) return "cluster:manus-20";
    if (/吴艳夺得举重|举重女子86公斤/i.test(t)) return "cluster:ag-wu-yan";
    if (/中国男乒优势|国乒启程回国|王楚钦称唯一遗憾/i.test(t)) return "cluster:ag-tt-2026";
    if (/北京大学禁止赴风景名胜区开会|多所高校下发过紧日子/i.test(t)) return "cluster:campus-austerity";
    if (/仅退款把商家逼成/i.test(t)) return "cluster:only-refund";
    if (/接力夺冠姑娘们把国旗|女子4×100米接力/i.test(t)) return "cluster:ag-relay";
    if (/创亚运最差战绩 国羽|羽毛球选手吐槽亚运会/i.test(t)) return "cluster:ag-badminton";
    if (/教育部：坚决拥护党中央决定/i.test(t)) return "cluster:moe-lixin";
    if (/国庆大花篮里有什么花/i.test(t)) return "cluster:nday-baskets";
    if (/比利时对法国|比利時對法國|belgium vs france/i.test(t))
      return "cluster:nations-league";
    if (/习近平抵达美国|习近平：中美应该成为伙伴|习近平：中国和美国|特朗普夫妇机场迎接|特朗普挥手并目送|美军战机致敬习主席|沿途人群唱起《我的祖国》|在华盛顿遇见中美|跨越太平洋的历史性握手|中美元首半年内|中美元首华盛顿会晤|中美元首华盛顿再次见面|特朗普抵达机场|特朗普提前近1小时抵达机场|特朗普夫人说美方要拿出最高礼遇|特朗普遗憾欢迎晚宴|小球接力|专家称美国总统接机|中美关系三个没有变|习主席访问美国|习近平同美国总统特朗普会谈|习近平在欢迎宴会上的祝酒辞|习近平和彭丽媛出席欢迎宴会|白宫墙上悬挂中美元首握手照片|特朗普夫妇热情迎接习近平夫妇|特朗普：这是一次“伟大的会晤”|白宫响起“月亮代表我的心”|中美元首夫人参观国立亚洲艺术博物馆|特朗普在欢迎宴会上发表致辞|中美元首会谈的开场白|中美两国元首夫妇观看海军陆战队表演|中美经贸团队达成一份新的联合安排|中美元首不到半年实现互访|战机飞越白宫|中美不必讳言竞争|习近平和彭丽媛同特朗普夫妇茶叙|习近平圆满结束对美国的国事访问|特朗普：这次访问富有成效|中美元首夫妇茶叙|中美两国元首夫妇茶叙|中美两国元首夫妇参观美国国家档案馆|从一撇一捺看中美青年双向奔赴|我和尼克松作出了相同的选择|习近平主席美国之行|把中美建设性战略稳定关系|中美关系定位内涵|中美达成八点成果|中美八点成果共识|美国罕见超规格接待|习主席圆满结束对美国|大国正确相处的新路|第八轮中美经贸磋商|中美建立推进贸易理事会|80秒回顾习近平美国之行/i.test(t))
      return "cluster:xi-us-visit";
    if (/电车.?买得起修不起|买得起修不起/i.test(t)) return "cluster:ev-repair-cost";
    if (/武契奇宣布辞职|武契奇正式辞职|^武契奇/i.test(t)) return "cluster:vucic-resign";
    if (/特奥多罗极端反华|特奥多罗/i.test(t)) return "cluster:teodoro-ph";
    if (/贷款中介这几天集体删除|贷款中介集体删除朋友圈/i.test(t)) return "cluster:loan-agent-ban";
    if (/蔚来吉利.?充换电|吉利安聪慧回应与蔚来/i.test(t)) return "cluster:nio-geely-swap";
    if (/下半年来最强冷空气/i.test(t)) return "cluster:cold-air-sep";
    if (/高铁集中上新|四条新线今日开通|京港高铁雄商/i.test(t)) return "cluster:cn-hsr-sep28";
    if (/陈圆将|110米栏冠军|吴艳妮.?100米栏|吴艳妮决赛/i.test(t)) return "cluster:ag-hurdles";
    if (/王曼昱亚运女单|王曼昱总共就参加/i.test(t)) return "cluster:ag-tt-2026";
    if (/原研药和仿制药/i.test(t)) return "cluster:originator-generic";
    if (/中国四足机器人/i.test(t)) return "cluster:quadruped-robot";
    if (/小米18Pro.?防窥|小米18Pro 缓解|卢伟冰拉黑10年|雷军评论区呼吁无防窥|^雷军 小米18Pro$/i.test(t))
      return "cluster:xiaomi-18pro";
    if (/iPhone18Pro系列国内销量|苹果18Pro开售7天/i.test(t)) return "cluster:iphone18";
    if (/问界华为合作模式|问界每车十三万|科技新一说问界/i.test(t)) return "cluster:aito-seres";
    if (/norway vs portugal|挪威1比2葡萄牙|^歐國聯$|^欧国联$/i.test(t))
      return "cluster:nations-league";
    if (/^風 眼$|^風眼$|^风眼$/i.test(t)) return "cluster:storm-eye";
    if (/^旺角$/i.test(t)) return "cluster:mong-kok";
    if (/传华为或于今年11月推出星耀/i.test(t)) return "cluster:huawei-xingyao";
    if (/Muse下载量或超ChatGPT/i.test(t)) return "cluster:meta-muse";
    if (/荣耀Magic9/i.test(t)) return "cluster:honor-magic9";
    if (/英伟达押注玻璃基板/i.test(t)) return "cluster:nvidia-huang";
    if (/OpenAI等调查数万起AI/i.test(t)) return "cluster:openai-ns";
    if (/豆包手机助手致歉/i.test(t)) return "cluster:doubao-phone";
    if (/一对大熊猫即将赴美|“平平”“福双”将赴美|平平.*福双|美民众热烈期盼大熊猫/i.test(t))
      return "cluster:pandas-atlanta";
    if (/劉歡|刘欢|缅怀刘欢|痛失我欢|弯弯的月亮|刘欢最瘦|刘欢到退休|春晚导演组发文悼念刘欢/i.test(t))
      return "cluster:liu-huan";
    if (/0元购机|三大运营商为何全面暂停/i.test(t)) return "cluster:zero-yuan-phone";
    if (/英格蘭對西班牙|england vs spain|欧国联英格兰|英格兰2比3西班牙/i.test(t))
      return "cluster:nations-league";
    if (/林诗栋|蒯曼|王楚钦|王楚欽|孙颖莎|亚运乒乓球|國乒|国乒/i.test(t))
      return "cluster:ag-tt-2026";
    if (/销量暴涨超1600%|中秋爆款在欧洲/i.test(t)) return "cluster:gz-mooncake-export";
    if (/中国队 第100金|中国队冲金点/i.test(t)) return "cluster:ag-100-gold";
    if (/尘封36年的纪录|粟文/i.test(t)) return "cluster:suwen-tj";
    if (/打破苏炳添|亚洲新飞人|布里蓬/i.test(t)) return "cluster:ag-100m";
    if (/google's birthday/i.test(t)) return "cluster:google-bday";
    if (/饮 茶|飲茶|^饮茶$/i.test(t)) return "cluster:yum-cha";
    if (/大坑舞火龍|大坑舞火龙/i.test(t)) return "cluster:taihang-dragon";
    if (/十五的月亮十七圆/i.test(t)) return "cluster:full-moon-17";
    if (/陈芋汐|卢为10米台/i.test(t)) return "cluster:ag-diving";
    if (/中国驻泰国大使馆|泰国曼谷全市成为灾区/i.test(t)) return "cluster:bangkok-flood";
    if (/鄂尔多斯盆地|千亿方深层煤层气/i.test(t)) return "cluster:ordos-cbm";
    if (/罗湖|^羅湖$|皇崗口岸|皇 崗 口岸/i.test(t)) return "cluster:hk-border";
    if (/以色列大使被逐出联合国/i.test(t)) return "cluster:israel-unga";
    if (/Pocket4|大疆联名|华为回应与大疆/i.test(t)) return "cluster:huawei-dji-pocket";
    if (/曙光8000/i.test(t)) return "cluster:sugon-8000";
    if (/C盘爆红/i.test(t)) return "cluster:c-drive";
    if (/Claude刷新物理学/i.test(t)) return "cluster:claude-physics";
    if (/马斯克说中国AI|马斯克称中国AI/i.test(t)) return "cluster:musk-china";
    if (/一部iPhone到底有多贵|王自如称不建议换机iPhone/i.test(t))
      return "cluster:iphone18";
    if (/洪楗華|洪健華/i.test(t)) return "cluster:hung-kin-wah";
    if (/奕境X9|奕境 X9/i.test(t)) return "cluster:avatr-x9";
    if (/Optimus|特斯拉Optimus/i.test(t)) return "cluster:tesla-optimus";
    if (/陈妤颉|小孩姐能飞|宁波小孩姐|17岁“女飞人”/i.test(t))
      return "cluster:chen-yujie";
    if (/唐寧|唐宁被经纪公司|前TVB花旦唐宁/i.test(t)) return "cluster:tong-ning";
    if (/四条高铁将开通|京港高铁雄安/i.test(t)) return "cluster:cn-hsr-sep26";
    if (/一对大熊猫即将赴美|“平平”“福双”将赴美|平平.*福双/i.test(t))
      return "cluster:pandas-atlanta";
    if (/国家出手调控油价|国际油价25日下跌/i.test(t)) return "cluster:oil-price-ctrl";
    if (/宜宾地震|四川宜宾发生4\.5级/i.test(t)) return "cluster:yibin-quake";
    if (/中国天眼|FAST升级/i.test(t)) return "cluster:fast-seabed";
    if (/硅基生物看人工智能短剧/i.test(t)) return "cluster:ai-short-drama";
    if (/維園花燈|维园花灯|雄圖花燈/i.test(t)) return "cluster:victoria-lantern";
    if (/超級 市場|超级市场/i.test(t)) return "cluster:parknshop-88";
    if (/^中秋節$|^中秋节$|^中秋$|中秋節 2026|mid-autumn festival|低糖月饼|为什么中秋要在八月十五|第一批中秋月亮/i.test(t)) return "cluster:midautumn-2026";
    if (/荷蘭對德國|葡萄牙對威爾斯|^歐國聯$|^nations league$|norway vs denmark/i.test(t))
      return "cluster:nations-league";
    if (/第一波出发的大聪明堵路上了|广昆高速肇庆/i.test(t)) return "cluster:zq-holiday-traffic";
    if (/国家对成品油价格实施调控/i.test(t)) return "cluster:oil-price-ctrl";
    if (/孙卓被拐案/i.test(t)) return "cluster:sun-zhuo";
    if (/人类或在5年内对AI失去控制/i.test(t)) return "cluster:ai-control";
    if (/绿色 债券|绿色债券/i.test(t)) return "cluster:green-bond";
    if (/^e-道$/i.test(t)) return "cluster:e-channel";
    if (/^蔡天鳳$/i.test(t)) return "cluster:nancy-kwan";
    if (/美方应慎重处理台湾问题/i.test(t)) return "cluster:taiwan-us-xi";
    if (/比亚迪第2000座闪充/i.test(t)) return "cluster:byd-flash-charge";
    if (/四界集体回应余承东|余承东回应四界|余承东称问界今年新车|上汽追加10亿加注尚界|^赛力斯 华为$|重庆小康控股增持赛力斯|问界 四界/i.test(t))
      return "cluster:aito-seres";
    if (/游本昌|济公.*去世|宝总的爷叔/i.test(t)) return "cluster:you-benchang";
    if (/国羽|羽毛球女团/i.test(t)) return "cluster:asian-games-badminton";
    if (/腾讯龙虾/i.test(t)) return "cluster:tencent-lobster";
    if (/美团.?抽成/i.test(t)) return "cluster:meituan-cut";
    if (/在泰.*囚禁|3名中国女子在泰/i.test(t)) return "cluster:thailand-abduction";
    if (/张博恒/i.test(t)) return "cluster:zhang-boheng";
    if (/卫星互联网低轨/i.test(t)) return "cluster:sat-internet";
    if (/宾利.*电动|宾利.*纯电/i.test(t)) return "cluster:bentley-ev";
    if (/吉利.*智充|AI智充/i.test(t)) return "cluster:geely-charge";
    if (/考研报名|考研初试|^考研$/i.test(t)) return "cluster:kaoyan-2027";
    if (/中秋福利/i.test(t)) return "cluster:midautumn-welfare";
    if (/菜篮子/i.test(t)) return "cluster:veg-basket";
    if (/英国向中国返还/i.test(t)) return "cluster:uk-relics";
    if (/梅姨/i.test(t)) return "cluster:aunt-mei";
    if (/^mcl$/i.test(t)) return "cluster:mcl-cinema";
    if (/滙豐|汇丰/i.test(t)) return "cluster:hsbc";
    if (/AI重构智能手机/i.test(t)) return "cluster:ai-smartphone";
    if (/杨洋夺得举重|举重男子60公斤/i.test(t)) return "cluster:asian-games-weightlifting";
    if (/中国队两小时连夺9金|亚运会官网追不上/i.test(t)) return "cluster:asian-games-2026";
    if (/獨居長者|独居长者/i.test(t)) return "cluster:hk-elderly-alone";
    if (/佳宝食品|佳寶食品/i.test(t)) return "cluster:kai-bo";
    if (/關嘉敏|关嘉敏|关嘉敦/i.test(t)) return "cluster:carman-kwan";
    if (/降压疫苗|打一针管数月的降压疫苗/i.test(t)) return "cluster:bp-vaccine";
    if (/十五五.*养老服务法|5300多万名老年人享受老年人补贴/i.test(t))
      return "cluster:elderly-care-law";
    if (/豆包员工感慨|豆包成边缘产品|豆包在最后一刻也不装了/i.test(t))
      return "cluster:doubao-edge";
    if (/一张物流网跑出中国加速度/i.test(t)) return "cluster:china-logistics";
    if (/兰香如故/i.test(t)) return "cluster:lanxiang-tw";
    if (/中国女排夺冠 香港记者|中国女排/i.test(t)) return "cluster:china-volleyball";
    if (/任正非重申华为不造车/i.test(t)) return "cluster:ren-zhengfei";
    if (/八达通|八達通/i.test(t)) return "cluster:octopus";
    if (/^月餅$|^月饼$|95后对月饼|美心月饼|月饼市场从/i.test(t)) return "cluster:mooncake";
    if (/闲鱼公布调查结果|闲鱼已报案|闲鱼 天才程序员|闲鱼 甩锅/i.test(t))
      return "cluster:xianyu-probe";
    if (/安徽、河南、福建省委书记|安徽河南福建省委书记|刘宁卸任河南省委书记|李乐成任安徽省委书记/i.test(t))
      return "cluster:provincial-secretaries";
    if (/live nation|livenation/i.test(t)) return "cluster:live-nation";
    if (/瑪利諾中學|玛利诺中学/i.test(t)) return "cluster:maryknoll-drinks";
    if (/莊太量|庄太量/i.test(t)) return "cluster:terence-chong";
    if (/^房屋署$/i.test(t)) return "cluster:hk-housing-dept";
    if (/台当局称小红书文化侵略|国台办回应/i.test(t)) return "cluster:tao-xhs";
    if (/解放军报发表社论/i.test(t)) return "cluster:pla-editorial";
    if (/教育部：学位跟着人口走|每周至少半天校外实践|中国接受过高等教育人口|双一流本科将扩容/i.test(t))
      return "cluster:moe-15th";
    if (/伊朗外长与美特使|伊朗总统抵达纽约/i.test(t)) return "cluster:iran-unga";
    if (/苹果出手限制开屏摇一摇/i.test(t)) return "cluster:apple-shake-ads";
    if (/朝鲜街头中国车/i.test(t)) return "cluster:dprk-china-cars";
    if (/马斯克谈特斯拉上海|马斯克说未来最重要的是会提问|马斯克给年轻人提建议/i.test(t))
      return "cluster:musk-china";
    if (/卢伟冰说小米18|卢伟冰称小米18/i.test(t)) return "cluster:xiaomi-18pro";
    if (/仰望超豪华行政轿车/i.test(t)) return "cluster:yangwang-sedan";
    if (/油价上涨 换电车|油价上调预期/i.test(t)) return "cluster:oil-pre-holiday";
    if (/习近平向全国农民/i.test(t)) return "cluster:farmers-day";
    if (/中国民企500强/i.test(t)) return "cluster:private500";
    if (/日本女排颁奖仪式/i.test(t)) return "cluster:asian-games-2026";
    if (/汪顺十年前就说/i.test(t)) return "cluster:asian-games-2026";
    if (/王楚钦孙颖莎|孙颖莎王楚钦/i.test(t)) return "cluster:asian-games-tt";
    if (/苹果新款Mac mini/i.test(t)) return "cluster:mac-mini-m6";
    if (/OpenAI新模型降价/i.test(t)) return "cluster:gpt6-sol";
    if (/骁龙发布安卓2nm|高通发布两款2纳米/i.test(t)) return "cluster:qualcomm-2nm";
    if (/摘了面具才发现跳舞的是机器人|机器人和人跳舞已经分不出了/i.test(t))
      return "cluster:humanoid-games";
    if (/^司機$|^套餐$/i.test(t)) return "cluster:hk-driver-meal";
    if (/張家朗|张家朗/i.test(t)) return "cluster:cheung-ka-long";
    if (/覃伟中|覃偉中/i.test(t)) return "cluster:qin-weizhong";
    if (/鼓岭情缘|复信.*美国.*高校|跨越山海续写/i.test(t))
      return "cluster:xi-us-students";
    if (/China Haul/i.test(t)) return "cluster:china-haul";
    if (/马斯克建议有时间|马斯克感叹中国|马斯克谈特斯拉上海|马斯克说未来最重要|马斯克给年轻人提建议/i.test(t))
      return "cluster:musk-china";
    if (/苹果不建议给iPhone贴膜|苹果客服称苹果并不生产膜|苹果高管称屏幕/i.test(t))
      return "cluster:iphone-film";
    if (/朱广权 秋天/i.test(t)) return "cluster:zhu-guangquan-autumn";
    if (/5G\+6G|6G核心/i.test(t)) return "cluster:5g-6g";
    if (/小米首发第六代骁龙|第六代骁龙8|小米18Pro/i.test(t))
      return "cluster:xiaomi-snapdragon";
    if (/苹果不建议给iPhone贴膜|苹果高管称屏幕/i.test(t))
      return "cluster:iphone-film";
    if (/ClaudeOpus5|Claude Opus 5\.5|Anthropic发布Claude/i.test(t))
      return "cluster:claude-opus55";
    if (/GPT6Sol|GPT-6 Sol|GPT-6 Sol和Luna/i.test(t)) return "cluster:gpt6-sol";
    if (/MetaMuse|Meta Muse|扎克伯格的Muse|中国版Muse/i.test(t))
      return "cluster:meta-muse";
    if (/^秋分$|今日秋分|为什么说秋分/i.test(t)) return "cluster:qiufen";
    if (/維園花燈|维园花灯/i.test(t)) return "cluster:victoria-lantern";
    if (/定期存款|多家银行存款利息/i.test(t)) return "cluster:deposit-rates";
    if (/编造.*创始人不喝|深圳罗某某/i.test(t)) return "cluster:sz-rumour-detain";
    if (/消费帮扶展.*假翡翠|广州.*假翡翠/i.test(t)) return "cluster:gz-jade";
    if (/林诗栋|王皓质问林诗栋/i.test(t)) return "cluster:lin-shidong";
    if (/习近平向全国农民|农民致以节日/i.test(t)) return "cluster:farmers-day";
    if (/祝福祖国大花篮/i.test(t)) return "cluster:nday-baskets";
    if (/周琦.*亚运会/i.test(t)) return "cluster:zhou-qi-ag";
    if (/金建宇/i.test(t)) return "cluster:kim-gunwoo";
    if (/高通发布2纳米/i.test(t)) return "cluster:qualcomm-2nm";
    if (/OPPO发布会|被OPPO原相机|OPPO新机|OPPO新旗舰/i.test(t))
      return "cluster:oppo-event";
    if (/国家发改委推动北斗/i.test(t)) return "cluster:beidou";
    if (/广汽传祺/i.test(t)) return "cluster:gac-trumpchi";
    if (/南海海域有火箭发射/i.test(t)) return "cluster:scs-rocket";
    if (/中国发现超大型铜金矿/i.test(t)) return "cluster:copper-gold";
    if (/中国首批航天员/i.test(t)) return "cluster:first-astronauts";
    if (/伊朗外长与美特使/i.test(t)) return "cluster:iran-us-envoy";
    if (/俄罗斯32座最大炼油厂/i.test(t)) return "cluster:ru-refineries";
    if (/张兴海.*华为/i.test(t)) return "cluster:zhang-xinghai-hw";
    if (/江淮回应与华为/i.test(t)) return "cluster:jac-huawei";
    if (/问界升级为赛力斯/i.test(t)) return "cluster:aito-seres";
    if (/习近平复信美国|复信美国10所高校/i.test(t))
      return "cluster:xi-us-students";
    if (/深圳市委|覃伟中/i.test(t)) return "cluster:qin-weizhong";
    if (/美心月饼/i.test(t)) return "cluster:maxim-mooncake";
    if (/二十届五中全会|五中全会10月/i.test(t)) return "cluster:plenum-20-5";
    if (/代孕机构|贩卖多余婴儿/i.test(t)) return "cluster:surrogacy-trafficking";
    if (/两部门紧急拨付|2亿支持4省救灾/i.test(t)) return "cluster:disaster-2bn";
    if (/豪华燃油车|腰斩式.?降价|奥迪中国声明/i.test(t))
      return "cluster:ice-luxury-cut";
    if (/商品消费扩容升级|消费扩容升级的三重机制/i.test(t))
      return "cluster:consumption-20";
    if (/雷军澄清早餐|雷军回应.?武汉街头|雷军直播|雷军回应打新宇树|打新宇树赚/i.test(t))
      return "cluster:leijun-unitree";
    if (/国家电网传来重磅突破/i.test(t)) return "cluster:sgcc-breakthrough";
    if (/AI或可替代教师|AI真成了大学里的洪水猛兽/i.test(t))
      return "cluster:ai-campus";
    if (/潘展乐|张展硕|中国女排vs日本女排|中国队亚运会|看中国游泳队|难民代表队首次亮相亚运会|^亚运会$/i.test(t))
      return "cluster:asian-games-2026";
    if (/Meta市值一夜暴增|Muse登上苹果|纳指涨近600点/i.test(t))
      return "cluster:meta-muse";
    if (/美半导体股暴涨|美股半导体|AMD总市值|英特尔暴涨|美股科技股集体大涨/i.test(t))
      return "cluster:us-semi-rally";
    if (/iPhone18Pro吐槽|网友吐槽iPhone18Pro|iPhone 18系列第一批受害者|iPhone18系列第一批/i.test(t))
      return "cluster:iphone18";
    if (/小米开源MiMoV2\.6|小米MiMoV2\.6/i.test(t)) return "cluster:xiaomi-mimo";
    if (/华为Mate90/i.test(t)) return "cluster:huawei-mate90";
    if (/西安比亚迪急招/i.test(t)) return "cluster:byd-xian";
    if (/vivo ?X500|X500系列|X500 Pro Max|灭霸500/i.test(t))
      return "cluster:vivo-x500";
    if (/柬埔寨.?8号电诈|柬埔寨电诈园区/i.test(t)) return "cluster:cambodia-scam";
    if (/油价节前或大涨/i.test(t)) return "cluster:oil-pre-holiday";
    if (/刘雨昕帮谢金燕|谢金燕回应没戴麦|肖战湾区升明月|闫妮说去年大湾区/i.test(t))
      return "cluster:gba-moonrise";
    if (/王一博香港帆船/i.test(t)) return "cluster:wang-yibo-hk-sail";
    if (/手机厂商大乱斗 闲鱼|^闲鱼的双11$/i.test(t)) return "cluster:xianyu-phones";
    if (/SpaceXAI发布Grok|Grok4\.7/i.test(t)) return "cluster:grok-47";
    if (/^gemini$|google gemini/i.test(t)) return "cluster:gemini";
    if (/多地宣布结婚发钱/i.test(t)) return "cluster:marriage-cash";
    if (/做大做强先进制造业|制造业是立国之本/i.test(t))
      return "cluster:advanced-manufacturing";
    if (/公积金提取|“安居钱”|安居钱越来越好用|今起公积金/i.test(t))
      return "cluster:housing-fund-extract";
    if (/闲鱼.*涉黄|闲鱼暗藏涉黄/i.test(t)) return "cluster:xianyu-vice";
    if (/湾区升明月/i.test(t)) return "cluster:gba-moonrise";
    if (/亞運會2026|^亚运会$|潘展乐|今日亚运将决出/i.test(t))
      return "cluster:asian-games-2026";
    if (
      /iPhone18ProMax1T|iPhone18Pro首销|苹果高管谈iPhone|苹果拆分iPhone18|苹果M6芯片/i.test(
        t,
      )
    )
      return "cluster:iphone18";
    if (/智界RX发布会|华为引望声明|华为乾崑将持续推进问界|华为阔直板手机/i.test(t))
      return "cluster:huawei-auto";
    if (/小米18Pro|卢伟冰确认小米|卢伟冰爆料小米/i.test(t))
      return "cluster:xiaomi-18pro";
    if (/董明珠卸任|格力电商换帅/i.test(t)) return "cluster:gree-zhuhai";
    if (/北大复旦校长|是什么让北大复旦/i.test(t)) return "cluster:ai-education";
    if (/卡宴降30万/i.test(t)) return "cluster:cayenne-cut";
    if (/农民交公粮/i.test(t)) return "cluster:grain-pension";
    if (/挂靠参保偷取社保/i.test(t)) return "cluster:fake-social-insurance";
    if (/鹏城首发星/i.test(t)) return "cluster:pengcheng-sat";
    if (/聚能环/i.test(t)) return "cluster:gas-concentrator";
    if (/廖碧兒/i.test(t)) return "cluster:bernice-liu";
    if (/阮嘉敏|吳旭東/i.test(t)) return "cluster:yuen-ka-man";
    if (/^google$|^ai$/i.test(t)) return "cluster:google-ai";
    if (/阿仙奴|^arsenal$/i.test(t)) return "cluster:arsenal";
    if (/朱振國|廖智勇/i.test(t)) return "cluster:chu-chun-kwok";
    if (/五年規劃|五年规划|照顧 者|照顾者津貼|施政報告2026|施政报告2026/i.test(t))
      return "cluster:hk-policy-address";
    if (/^918$|九一八|勿忘九一八|勿忘！勿忘/i.test(t)) return "cluster:918-95";
    if (/第23届东博会|东博会峰会/i.test(t)) return "cluster:caexpo-2026";
    if (/楼市进入.?二手房|全款买房的人越来越多/i.test(t)) return "cluster:secondhand-homes";
    if (/南医大导师被造谣/i.test(t)) return "cluster:smu-rumour";
    if (/中俄安理会投下反对票|中国和俄罗斯投下反对票/i.test(t)) return "cluster:unsc-iran";
    if (/英特尔市值一夜暴涨/i.test(t)) return "cluster:intel-rally";
    if (/华为发布全新AI计算架构|华为突破鸿蒙依旧靠单核/i.test(t))
      return "cluster:huawei-ai-arch";
    if (/小鹏G9L价格炸裂|小鹏G9L起步即满配/i.test(t)) return "cluster:xpeng-g9l";
    if (/上1休1上5休3/i.test(t)) return "cluster:work-roster";
    if (/机顶盒即将退场/i.test(t)) return "cluster:set-top-box";
    if (/曼城對諾里奇|man city vs norwich/i.test(t)) return "cluster:man-city";
    if (/今日亚运会半决赛中国男篮|亚运会有日本选手被分配/i.test(t))
      return "cluster:asian-games-bball";
    if (/中医暂不纳入首批医保/i.test(t)) return "cluster:tcm-nhsa";
    if (/施政報告|施政报告|醫療券|医疗券/i.test(t)) return "cluster:hk-policy-address";
    if (/百\s*佳|parknshop|超級\s*市場|超级市场/i.test(t)) return "cluster:parknshop-88";
    if (/利物浦對熱刺|liverpool vs spurs|英聯盃|carabao cup/i.test(t))
      return "cluster:lfc-spurs-carabao";
    if (/消费券|消費券|^补贴$|^補貼$/i.test(t)) return "cluster:hk-vouchers";
    if (/银色债券|銀色債券|銀.?債|银.?债/i.test(t)) return "cluster:silver-bond";
    if (/平陆运河|西部多了一个|沿海城市/i.test(t)) return "cluster:pinglu-canal";
    if (/一劳永逸解决台湾|崔天凯/i.test(t)) return "cluster:cui-taiwan";
    if (/习近平南亚之行|南亚之行三大成果/i.test(t)) return "cluster:xi-brics-delhi";
    if (/问界售后|问界大饭店|问界说明|问界将独立|问界独立迎接暴风雨|问界撤出鸿蒙智行|赛力斯华为分家|华为赛力斯合作模式|^赛力斯$/i.test(t))
      return "cluster:aito-seres";
    if (/黄仁勋表示中国没人谈AI末日|中国没人谈AI末日/i.test(t)) return "cluster:huang-ai-doom";
    if (/一箭9星|引力一号|直击引力一号/i.test(t)) return "cluster:gravity1-9sat";
    if (/用AI裁了70多人/i.test(t)) return "cluster:ai-layoffs";
    if (/一线城市二手房价|楼市基本触底/i.test(t)) return "cluster:tier1-homes";
    if (/40年房贷全面落地/i.test(t)) return "cluster:mortgage-40y";
    if (/弟弟离世数周|社恐哥哥无法自理/i.test(t)) return "cluster:hk-brothers";
    if (/国乒出征亚运会|^亚运会$|王楚钦“一老带四新”/i.test(t)) return "cluster:asian-games-tt";
    if (/女律师被砸身亡|女子被高空抛物致死/i.test(t)) return "cluster:changchun-brick";
    if (/纳指跌超200点|美國加息|^加息$/i.test(t)) return "cluster:us-rates";
    if (/华为\s*造车|任正非曾谈华为不造车|华为高管谈超越苹果|华为ICT目标是成为英伟达/i.test(t))
      return "cluster:huawei-auto-split";
    if (/雷军四天四城|小米高管回应澎程/i.test(t)) return "cluster:xiaomi-pengcheng";
    if (/广汽|一汽股份|南北丰田|广汽集团/i.test(t)) return "cluster:gac-faw";
    if (/醫療券|医疗券/i.test(t)) return "cluster:hk-hcv";
    if (/hyrox|joanna wietrzyk/i.test(t)) return "cluster:hyrox";
    if (/始终把人民生命安全放在首位/i.test(t)) return "cluster:flood-safety";
    if (/牛肉价格持续上涨/i.test(t)) return "cluster:beef-prices";
    if (/未来五年民生健康重磅规划/i.test(t)) return "cluster:health-15th";
    if (/灵活就业人员规模已超过2亿/i.test(t)) return "cluster:flex-work";
    if (/中国AI 美国AI|中国AI.*美国AI/i.test(t)) return "cluster:cn-us-ai";
    if (/王毅：希望法方恪守一个中国|恪守一个中国原则/i.test(t))
      return "cluster:wang-yi-fr";
    if (/“钨”呼|钨呼 起飞/i.test(t)) return "cluster:tungsten";
    if (/社保缴费新基数/i.test(t)) return "cluster:社保-base";
    if (/楼盘.?抱团涨价|多城楼盘/i.test(t)) return "cluster:home-prices";
    if (/^債券$|^债券$/i.test(t)) return "cluster:hk-bonds";
    if (/快達票/i.test(t)) return "cluster:kkday";
    if (/格價資訊通/i.test(t)) return "cluster:price-app";
    if (/萊萬特對巴塞隆納|莱万特对巴塞/i.test(t)) return "cluster:levante-barca";
    if (/SiriAI正式发布|SiriAI/i.test(t)) return "cluster:siri-ai";
    if (/荣耀Magic9/i.test(t)) return "cluster:honor-magic9";
    if (/白云展览中心|静音\+无尘/i.test(t)) return "cluster:gz-airfilm";
    if (/饮用水报告/i.test(t)) return "cluster:drinking-water";
    if (/中国人挖运河顺手造万亩良田/i.test(t)) return "cluster:canal-farmland";
    if (/特朗普急了 致电黄仁勋|致电黄仁勋斥责AI危险论/i.test(t))
      return "cluster:trump-huang";
    if (/iPhone终于支持调休闹钟|iOS27闹钟支持调休/i.test(t))
      return "cluster:ios27-alarm";
    if (/三大AI巨头|马斯克呼吁减缓AI|马斯克支持减速AI|AI三大死敌|25位菲奖得主联名炮轰AI|AI降速呼声重挫芯片股/i.test(t))
      return "cluster:ai-slowdown";
    if (/人类语言被AI一秒抛弃/i.test(t)) return "cluster:ai-language";
    if (/我国硬核成果上新了/i.test(t)) return "cluster:hardtech-results";
    if (/iPhone18预定后香港信用卡盗刷/i.test(t)) return "cluster:hk-iphone-fraud";
    if (/任正非/.test(t)) return "cluster:ren-zhengfei";
    if (/六合彩.?故障|六合彩.?壞.?機|mark six jackpot/i.test(t))
      return "cluster:mark-six-fault";
    if (/韩国股市放大招/.test(t)) return "cluster:kr-stocks";
    if (/王曼昱/.test(t)) return "cluster:wang-manyu";
    if (/出现这种感觉 说明你AI成瘾|AI成瘾/.test(t)) return "cluster:ai-addiction";
    if (/在读75万 中国博士|中国博士真的过剩/.test(t)) return "cluster:phd-surplus";
    if (/四大国有行今年缩招/.test(t)) return "cluster:socb-hiring";
    if (/巴基斯坦副总理兼外长最新涉华/.test(t)) return "cluster:pk-china";
    if (/也门冲突快速升级|数千人伤亡！也门/.test(t)) return "cluster:yemen";
    if (/东北季风/.test(t)) return "cluster:hk-observatory";
    if (/OPPO FindX10/i.test(t)) return "cluster:oppo-findx10";
    if (/麒麟9050/.test(t)) return "cluster:kirin-9050";
    if (/华为Mate90/.test(t)) return "cluster:huawei-mate90";
    if (/智谱完成约50亿美元/.test(t)) return "cluster:zhipu-funding";
    if (/上5休1/.test(t)) return "cluster:work-roster";
    if (/我国从来没有第一学历/.test(t)) return "cluster:first-degree";
    if (/罗永浩骂苹果/.test(t)) return "cluster:luo-yonghao";
    if (/wtt澳門|wtt澳门|2025年wtt/i.test(t)) return "cluster:wtt-macao";
    if (/筑牢金砖|寻找.?金砖温度/.test(t)) return "cluster:brics-2026";
    if (/十人曼城|英超官方：哈兰德|英超承认哈兰德|哈兰德 恩佐|哈兰德进球应无效/.test(t))
      return "cluster:man-city";
    if (/青岛货轮|青島貨輪|北海造船/i.test(t)) return "cluster:qingdao-ship-fire";
    if (/胡塞|油价要调了|^油价$|^油價$|红海要地|曼德海峡/i.test(t))
      return "cluster:oil-houthi";
    if (/一箭六星/i.test(t)) return "cluster:six-sat-launch";
    if (/林行止/i.test(t)) return "cluster:lam-hang-chi";
    if (/余偉文|余伟文/i.test(t)) return "cluster:eddie-yue";
    if (/许绍雄|許紹雄/i.test(t)) return "cluster:hui-siu-hung";
    if (/普通人出境变难|出境变难/i.test(t)) return "cluster:exit-rules";
    if (/日韩股市大跌/i.test(t)) return "cluster:kr-jp-stocks";
    if (/智己LS6|智己ls6/i.test(t)) return "cluster:im-ls6";
    if (/罗永浩|vivo折叠|讽刺广告/i.test(t)) return "cluster:luo-yonghao";
    if (/华为Mate90|mate90/i.test(t)) return "cluster:huawei-mate90";
    if (/中汽认证中心/i.test(t)) return "cluster:cata-suspend";
    if (/双休购/i.test(t)) return "cluster:shuangxiugou";
    if (/千里浩瀚/i.test(t)) return "cluster:avatr-qianli";
    if (/金砖|金磚|习近平离京出席金砖|习近平主席深刻阐述金砖/i.test(t))
      return "cluster:brics-2026";
    if (/DeepSeek\s*开口说话|DeepSeek.*语音|DeepSeek.*说话/i.test(t))
      return "cluster:deepseek-voice";
    if (/小米澎程|雷总去哪开门|雷军回应科技新一|网友最关心的不是车/i.test(t))
      return "cluster:xiaomi-pengcheng-delivery";
    if (/2030年进入世界汽车强国|智能网联新能源汽车产业发展/i.test(t))
      return "cluster:nev-15th-plan";
    if (/中国天眼|FAST中性氢|深海矿床|中国找矿有重大突破/i.test(t))
      return "cluster:fast-seabed";
    if (/渣打馬拉松|渣打马拉松/i.test(t)) return "cluster:sc-marathon-2027";
    if (/青马大桥|青馬大橋/i.test(t)) return "cluster:tsing-ma";
    if (/^食環署$|^食环署$/i.test(t)) return "cluster:fehd";
    if (/^長者$|^长者$/i.test(t)) return "cluster:hk-elderly";
    if (/^偷竊$|^偷窃$/i.test(t)) return "cluster:hk-theft";
    if (/^風$|^风$/i.test(t)) return "cluster:hk-wind";
    if (/meta ai/i.test(t)) return "cluster:meta-ai";
    if (/us open|兹维列夫|茲維列夫/i.test(t)) return "cluster:us-open-2026";
    if (/美股三大指数|美股.*四连跌/i.test(t)) return "cluster:us-stocks";
    if (/糖尿病患者人数突破两亿/i.test(t)) return "cluster:diabetes-233m";
    if (/携程|杀熟|罚了51\.79亿/i.test(t)) return "cluster:ctrip-kill";
    if (/铁头获刑|铁头退庭|网红铁头/i.test(t)) return "cluster:tietou";
    if (/哪吒汽车重整/i.test(t)) return "cluster:neta-auto";
    if (/网易UU远程|鸿蒙翻车/i.test(t)) return "cluster:uu-harmony";
    if (/一天已经不足24小时/i.test(t)) return "cluster:earth-spin";
    if (/18岁女子与男友争吵后坠亡/i.test(t)) return "cluster:gz-fall";
    if (/雷宇揚|雷宇扬|simon lui/i.test(t)) return "cluster:simon-lui";
    if (/iPhoneDuo|iPhone Duo|阔折叠|折叠屏最关键秘密|折叠屏比例泄密|库克亚洲行后对折叠屏|10台手机卖不出1台折叠屏|折叠屏三国杀/i.test(t))
      return "cluster:iphone-duo";
    if (/^火鍋$|^火锅$/i.test(t)) return "cluster:hotpot";
    if (/^彩票$|^彩票 /i.test(t)) return "cluster:lottery";
    if (/^911$|911事件25周年/i.test(t)) return "cluster:911-25";
    if (/和黃醫藥|和黄医药/i.test(t)) return "cluster:hutchmed";
    if (/^anthropic$/i.test(t)) return "cluster:anthropic";
    if (/看不见的贸易|服贸会|哈兰德立牌/i.test(t)) return "cluster:ciftis-2026";
    if (/燃油车卖不动|加油站怎么办/i.test(t)) return "cluster:ice-stations";
    if (/手机进入奢侈品|苹果价格把我的购物欲/i.test(t)) return "cluster:phone-luxury";
    if (/董建華|董建华|香港首任特首董建华|董建華逝世|董建华逝世生平|梁振英沉痛哀悼/i.test(t))
      return "cluster:tung-chee-hwa";
    if (
      /波圖對曼城|porto vs man city|哈兰德|歐冠|^champions league$|uefa champions|man utd vs sabah|曼联4-0|拜仁5比0|五大联赛欧冠|real madrid vs inter|皇马2比1国际米兰|拿坡里對兵工廠|napoli vs arsenal|利物浦對馬德里競技|liverpool vs atlético|巴萨欧冠|巴萨欧冠5比1/i.test(
        t,
      )
    )
      return "cluster:ucl-night";
    if (/毛泽东逝世50周年|毛泽东广场|缅怀毛主席|纪念毛泽东/i.test(t))
      return "cluster:mao-50th";
    if (/习近平同英国首相|伯纳姆通电话/i.test(t)) return "cluster:xi-uk";
    if (/铜价深夜狂飙|抢铜潮/i.test(t)) return "cluster:copper-rally";
    if (/这样的吃播该全面叫停了/i.test(t)) return "cluster:mukbang-ban";
    if (/高考数学132分/i.test(t)) return "cluster:xidian-math";
    if (/OpenAI宣布攻克千禧年|OpenAI提出NS方程|GPTImages/i.test(t))
      return "cluster:openai-ns";
    if (/小米回应澎程|小米澎程|澎程N90|小米 宁德时代/i.test(t))
      return "cluster:xiaomi-pengcheng";
    if (/苹果用户换华为|华为 备用机/i.test(t)) return "cluster:hw-backup";
    if (/iPhone18Pro发布会|苹果发布会前瞻|iPhone18Pro会涨价|特努斯苹果首秀|苹果发新带动闲鱼/i.test(t))
      return "cluster:apple-sept";
    if (/卤米松原研药|30元皮肤药涨到800元/i.test(t)) return "cluster:halometasone";
    if (/劣质燃油厂|央视曝光后 安徽山东河南/i.test(t)) return "cluster:dirty-diesel";
    if (
      /泥石流|吉隆|闻令而动|运-20赴西藏|生命至上闻令而动|生命至上！各方力量|nepal flood|^nepal$|尼泊尔|尼泊爾|调派中国救援队|救援队抵达西藏|多方力量向救灾|堰塞湖|堰塞体|冰岩崩|向西藏泥石流遇难|救援任务暂缓|消防救援力量向受灾|吉隆口岸卫星无人机|王毅同尼泊尔|S弯道打通|冲锋舟穿S弯|2141人|废墟之上 这一幕|小邬警官|网友意外拍到泥石流|医疗防疫分队前往救援|吉隆口岸大楼|吉隆口岸通信|挖掘机意外坠河|吉隆泥石流痕迹|西藏吉隆救援|尼泊尔泥石流联系|尼泊尔冰崩|被吉隆口岸淤泥|为何不炸开一条泄流通道|喜马拉雅冰川消融/i.test(
        t,
      )
    )
      return "cluster:gyirong-mudslide";
    if (/刘兆铭|劉兆銘|倩女幽魂.*姥姥/i.test(t)) return "cluster:lau-siu-ming";
    if (/习近平同埃及|塞西会谈|对埃及的国事访问|中埃两大文明|中国元首外交|书写中埃友好/i.test(t))
      return "cluster:xi-egypt";
    if (/小米澎程|小米汽车最便宜/i.test(t)) return "cluster:xiaomi-pengcheng";
    if (/偷拍未公开战机|国安部披露案件/i.test(t)) return "cluster:mss-jet";
    if (/山姆.*三文鱼|三文鱼寿司/i.test(t)) return "cluster:sams-sushi";
    if (/租者置其屋/i.test(t)) return "cluster:tps-scheme";
    if (/華姐冰室|华姐冰室/i.test(t)) return "cluster:wah-jie-cafe";
    if (/^布 文$|^布文$/i.test(t)) return "cluster:hugh-bowman";
    if (/艾佛頓對曼聯|everton vs man/i.test(t)) return "cluster:everton-utd";
    if (/女篮世界杯|中国女篮|意大利女篮/i.test(t)) return "cluster:china-womens-basketball";
    if (/绝不允许歪曲篡改抗战|钧正平评郭德纲|郭德纲篡改/i.test(t)) return "cluster:guo-degange-song";
    if (/联合国发布了新版世界地图/i.test(t)) return "cluster:un-map";
    if (/高息存款密集到期/i.test(t)) return "cluster:high-rate-deposits";
    if (/伊朗公布新型导弹/i.test(t)) return "cluster:iran-missile";
    if (/特斯拉降价/i.test(t)) return "cluster:tesla-price-cut";
    if (/鸿蒙7正式发布/i.test(t)) return "cluster:harmonyos-7";
    if (/余承东建议苹果|余承东 华为|余承东 pura/i.test(t)) return "cluster:yu-chengdong-hw";
    if (/用AI训练AI/i.test(t)) return "cluster:ai-train-ai";
    if (/iphone duo|iphoneduo|iphone18pro|iphone 18 pro|airpods ?5|ios.?27|苹果下架iphone|爱马仕橙|牙膏挤|苹果发布会|苹果秋季|国行iphone|iphoneair|iphone air|apple watch|苹果官网|^苹果$|苹果新机|史上最贵iphone|折叠屏iphone|四卡双待/i.test(t))
      return "cluster:apple-sept";
    if (/GPT-?6|GPT6|OpenAI总裁宣布AGI|OpenAI发布GPT-6|地球最强大模型GPT-6|美国AI大宕机|\bchatgpt\b/i.test(t))
      return "cluster:gpt6-astra";
    if (/Token贷/.test(t)) return "cluster:token-loan";
    if (/银色.?债券|銀色.?債券|銀.?債|银.?债/i.test(t)) return "cluster:silver-bond";
    if (/敬一丹/.test(t)) return "cluster:jing-yidan";
    if (/孙心然/.test(t)) return "cluster:sun-xinran";
    if (/AI短剧/i.test(t)) return "cluster:ai-short-drama";
    if (/海姆立克/.test(t)) return "cluster:heimlich";
    if (/微信：别取这种名字|微信.*封号/.test(t)) return "cluster:wechat-names";
    if (/下周上班时间有变/.test(t)) return "cluster:midautumn-shift";
    if (/习近平会见莫迪|会见莫迪/.test(t)) return "cluster:xi-modi";
    if (/沙田.*食物.?中毒|沙田 小學/.test(t)) return "cluster:shatin-food";
    if (/譚詠麟|谭咏麟|李克勤谭咏麟/.test(t)) return "cluster:alan-tam";
    if (/鍾麗淇/.test(t)) return "cluster:joyce-chung";
    if (/黃翠如/.test(t)) return "cluster:wong-tsui-ka";
    if (/陳松伶/.test(t)) return "cluster:chan-chung-ling";
    if (/苗.?彤/.test(t)) return "cluster:miao-tong";
    if (/^資產$|^资产$/.test(t)) return "cluster:hk-assets";
    if (/^退休$/.test(t)) return "cluster:hk-retirement";
    if (/支付宝.*假APP/.test(t)) return "cluster:alipay-fake";
    if (/发改委.*车企改革|大型车企改革与兼并/.test(t)) return "cluster:ndrc-auto-merger";
    if (/赵雷当爸爸/.test(t)) return "cluster:zhao-lei-dad";
    if (/广州取消校服|广州取消中小学校服/.test(t)) return "cluster:gz-uniform";
    if (/人人影视/.test(t)) return "cluster:yyets";
    if (/Cybercab|特斯拉汽车|特斯拉汽車|特斯拉预告|特斯拉預告/i.test(t)) return "cluster:tesla-cybercab";
    if (/折叠屏三国杀/.test(t)) return "cluster:fold-war";
    if (/外交部：已向韩方|光州双年展/.test(t)) return "cluster:gwangju-taiwan";
    if (/问界M9/i.test(t)) return "cluster:huawei-auto";
    if (/比什凯克时间|习近平再谈上合初心/.test(t)) return "cluster:sco-summit";
    if (/致敬伟大胜利|每个中国人都该记住0903|抗日战争胜利81|中国抗日战争拯救|九三盛大阅兵|今天 致敬伟大胜利/i.test(t))
      return "cluster:vj-day-2026";
    if (/告别机顶盒|广电一体化电视/i.test(t)) return "cluster:set-top-box";
    if (/微信新功能|微信 一键看未读|一键看未读/i.test(t)) return "cluster:wechat-unread";
    if (/全球股市大反转/i.test(t)) return "cluster:global-markets";
    if (/黃之鋒|黄之锋|joshua wong/i.test(t)) return "cluster:joshua-wong";
    if (/宇树科技|宇树市值|^宇树$/i.test(t)) return "cluster:unitree";
    if (/何超琼|章泽天采访何超琼/i.test(t)) return "cluster:pansy-ho";
    if (/gemini\s*3\.8/i.test(t)) return "cluster:gemini-38";
    if (/香港辟谣.*疫苗|一针防多癌/i.test(t)) return "cluster:hk-vaccine-rumour";
    if (/荷兰将.*黄金|86吨黄金/i.test(t)) return "cluster:nl-gold";
    if (/^利息$|債券 市場|^港元$/i.test(t)) return "cluster:hk-rates";
    if (/浪漫勇士/i.test(t)) return "cluster:romantic-warrior";
    if (/李月汝/i.test(t)) return "cluster:li-yueru";
    if (/50\.9%|新动能对规模以上工业/i.test(t)) return "cluster:nek-509";
    if (/小学老师转教初中/i.test(t)) return "cluster:teacher-reassign";
    if (/黄色预警.*暴雨|7省区部分地区有大到暴雨/i.test(t)) return "cluster:hk-storm";
    if (/草間彌生|草间弥生|yayoi kusama|\bkusama\b/i.test(t)) return "cluster:kusama";
    if (/徐 杰|徐杰/.test(t)) return "cluster:xu-jie";
    if (
      /天文台|^紅雨$|^天氣$|^天气$|hk observatory|\bhko\b|^weather$|^observatory$|紅色暴雨|低.?氣壓|低.?气压/i.test(
        t,
      )
    )
      return "cluster:hk-observatory";
    if (/苹果折叠屏|苹果6款新品|苹果首款折叠|苹果发布会|^apple$|iphone 18|华为苹果小米|你在等iPhone18还是折叠|折叠屏手机大战/i.test(t))
      return "cluster:apple-sept";
    if (/上海精神|上合组织|上海合作组织|上合峰会|上合力量|习近平将出席.*峰会|习近平主席推动上海精神|习近平抵达比什凯克|习主席访问吉尔吉斯斯坦|比什凯克出席上合|习近平会见普京|会见普京|习近平出席.“上海合作组织/i.test(t))
      return "cluster:sco-summit";
    if (/小米18Fold|雷军官宣小米18Fold|小米玄戒O3|小米18Fold 国产芯|小米18Fold售价|小米18Fold 配置|曝小米18Fold|小米搭载玄戒O3/i.test(t))
      return "cluster:xiaomi-18fold";
    if (/多款手机正式涨价|华为小米荣耀手机今日集体调价|老款手机集体涨价|手机涨价|华为、小米、荣耀回应涨价|手机一夜涨价|等发新机老款降价结果更贵|专家称手机售价很难大幅回落|新机涨价消费者花式抢救旧手机|华为小米荣耀手机集体涨价|手机涨价多家门店销售发声/i.test(t))
      return "cluster:phone-price-hike";
    if (/库克正式卸任|库克任苹果CEO|库克担任苹果CEO|库克变更为执行主席|苹果新任CEO|苹果CEO特努斯|苹果51岁新CEO|苹果官网已更新领导层|特努斯入驻微博|特努斯到底什么来头|特努斯年薪/i.test(t))
      return "cluster:cook-ceo";
    if (/百度完成双重主要上市/.test(t)) return "cluster:baidu-hk-listing";
    if (/香港大药房/.test(t)) return "cluster:hk-pharmacy";
    if (/20项措施推动消费|10万亿级消费新赛道/.test(t)) return "cluster:consumption-20";
    if (/豆包手机/.test(t)) return "cluster:doubao-phone";
    if (/智驾强制国标|智能驾驶强制性国家标准/.test(t)) return "cluster:adas-gb";
    if (/皇马.*西藏|请使用.“中国西藏”|将西藏与尼泊尔并列/.test(t)) return "cluster:rm-tibet";
    if (/enzo fernández|曼城1\.46亿|切尔西告别恩佐|签下恩佐/i.test(t)) return "cluster:enzo-city";
    if (/机器鸭|microduck/i.test(t)) return "cluster:microduck";
    if (/iphoneultra|iPhoneUltra/i.test(t)) return "cluster:iphone-ultra";
    if (/日本签署投降书|日本投降仪式/.test(t)) return "cluster:vj-day";
    if (/雙台风|双台风最新路径|^台风$|^颱風$/.test(t)) return "cluster:hk-storm";
    if (/阿斯頓維拉對兵工廠|aston villa vs arsenal/i.test(t))
      return "cluster:villa-arsenal";
    if (/深圳校服/.test(t)) return "cluster:sz-uniform";
    if (/^房屋署$/.test(t)) return "cluster:hk-housing-efas";
    if (/^夜生活$/.test(t)) return "cluster:hk-nightlife";
    if (/杨瀚森|楊瀚森/.test(t)) return "cluster:yang-hansen";
    if (/抖音崩了/.test(t)) return "cluster:douyin-outage";
    if (/华为Mate80/.test(t)) return "cluster:huawei-mate80";
    if (/电子布龙头/.test(t)) return "cluster:e-glass-cloth";
    if (/雷军回应小米汽车8月/.test(t)) return "cluster:xiaomi-auto-aug";
    if (/百万级产能缺口|订单排到3年后/.test(t)) return "cluster:ai-chip-gap";
    if (/barcelona vs rayo/i.test(t)) return "cluster:barcelona-liga";
    if (/华为三折叠|余承东上手华为全新三折叠|华为三折叠11年前手稿|华为新三折叠|余承东回应三折叠|华为首款三折叠|何刚问华为三折叠|MateXT2|mate xt/i.test(t))
      return "cluster:huawei-trifold";
    if (/中国汽车何以全球圈粉|中国车交付总统/i.test(t)) return "cluster:china-nev-export";
    if (/12306回应|二等座变无座/i.test(t)) return "cluster:12306-seat";
    if (/取消ETC|没装ETC|官方回应建议取消ETC/i.test(t)) return "cluster:etc-mobile";
    if (/学生带手机入校|多地立法严控学生带手机/i.test(t)) return "cluster:phone-school-ban";
    if (/14家央国企将开放|超60亿条高价值数据/i.test(t)) return "cluster:soe-data";
    if (/熱刺對紐卡索聯|热刺对纽卡索|tottenham.*newcastle|紐卡索聯/i.test(t))
      return "cluster:tottenham-newcastle";
    if (/六合彩/i.test(t)) return "cluster:mark-six";
    if (/宋亚东KO|黄景瑜疯狂拥抱宋亚东/i.test(t)) return "cluster:song-yadong-ufc";
    if (/集成电路海外|中国集成电路|我国集成电路出口/i.test(t)) return "cluster:ic-export";
    if (/四川内江地震|四川地震|四川隆昌|隆昌市5\.1|重庆震感/i.test(t)) return "cluster:sichuan-quake";
    if (/中华第一舰|战舰是怎样炼成的|哈尔滨舰/i.test(t)) return "cluster:plan-destroyer";
    if (/安大略湖|美国湖/i.test(t)) return "cluster:ontario-lake";
    if (/中共中央政治局召开会议/i.test(t)) return "cluster:politburo";
    if (/华为MateBook|MateBookProS/i.test(t)) return "cluster:huawei-matebook";
    if (/人民日报评小米|小米为中国半导体/i.test(t)) return "cluster:xiaomi-semiconductor";
    if (/康佳去年巨亏|康佳退市/i.test(t)) return "cluster:konka";
    if (/中芯国际/i.test(t)) return "cluster:smic";
    if (/高通6G|6G终端/i.test(t)) return "cluster:qualcomm-6g";
    if (/神23乘组|神23航天员/i.test(t)) return "cluster:shenzhou-23";
    if (/胜宏科技/i.test(t)) return "cluster:sun-and-king";
    if (/景甜|孙宇晨|孫宇晨/i.test(t)) return "cluster:jing-tian-sun";
    if (/bruno mars/i.test(t)) return "cluster:bruno-mars";
    if (/八达通|樂悠咭/i.test(t)) return "cluster:octopus";
    if (/巴塞隆納|畢爾包/i.test(t)) return "cluster:barcelona-liga";
    if (/赵心童/i.test(t)) return "cluster:zhao-xintong";
    if (/物业费调整/i.test(t)) return "cluster:property-fees";
    if (/燃油车4s|4s店倒闭/i.test(t)) return "cluster:ice-dealers";
    if (/塑料瓶价格/i.test(t)) return "cluster:pet-prices";
    if (/谁干掉了旅行社/i.test(t)) return "cluster:travel-agencies";
    if (/\bnvda\b|nvidia stock|^nvidia$/i.test(t)) return "cluster:nvda";
    if (/比尔盖茨|盖茨.*ai|gates/i.test(t)) return "cluster:gates-ai";
    if (/藿香正气水/.test(t)) return "cluster:huoxiang";
    if (/吳文傑|戴淑娆|戴淑嬈/.test(t)) return "cluster:hk-postmaster";
    if (/楼市重磅新政|房贷40年|能拿房再还贷|^房贷$|房贷最长40年|六大行房贷余额/.test(t)) return "cluster:mortgage-40y";
    if (/袁絲珩|袁丝珩|miss hk 2026|香港小姐2026|2026年香港小姐/.test(t)) return "cluster:miss-hk-2026";
    if (/梅艷芳|梅艳芳/.test(t)) return "cluster:anita-mui";
    if (/曼聯對葉士域治|man united vs ipswich|曼联对叶士域治/.test(t)) return "cluster:man-utd-ipswich";
    if (/快速 增強|快速增強|^氣旋$|^气旋$|^windy$/.test(t)) return "cluster:hk-cyclone-ri";
    if (/特斯拉推出.*model\s*3|平价版model\s*3/i.test(t)) return "cluster:tesla-model3";
    if (/女排|朱婷|赵勇考砸|泰国女排/.test(t)) return "cluster:china-volleyball";
    if (/coleman wong|黃澤林|黄泽林/.test(t)) return "cluster:coleman-wong";
    if (/切爾西對布萊頓|chelsea vs brighton/.test(t)) return "cluster:chelsea-brighton";
    if (/小鹏汽车六年半亏|小鹏汽车/.test(t)) return "cluster:xpeng-loss";
    if (/深圳海边新开了一个|黄金超市/.test(t)) return "cluster:sz-gold-hub";
    if (/9月新规来了|涉及公积金/.test(t)) return "cluster:sept-housing-fund";
    if (/美军袭击伊朗|伊朗打击驻约旦|伊朗最高领袖/.test(t)) return "cluster:iran-us";
    if (/片仔癀/.test(t)) return "cluster:pianzihuang";
    if (/超3000亿外资A股/.test(t)) return "cluster:a-share-foreign";
    if (/开学三件套/.test(t)) return "cluster:school-kit-prices";
    if (/华为李小龙称花11年/.test(t)) return "cluster:huawei-dream-11y";
    if (/长鑫|玄戒|lpddr6|江波龙|长鑫存储|长鑫LPDDR6|长鑫存储起诉/i.test(t)) return "cluster:cxmt-dram";
    if (/郑钦文/.test(t)) return "cluster:zheng-qinwen";
    if (/萊巴金娜|莱巴金娜|elena rybakina|萨巴伦卡|薩巴倫卡/.test(t))
      return "cluster:us-open-wta";
    if (/教师节|最美教师|做党和人民满意的好老师|习近平向广大教师/.test(t))
      return "cluster:teachers-day";
    if (/宁德时代/.test(t)) return "cluster:catl-alarm";
    if (/服贸会/.test(t)) return "cluster:ciftis-2026";
    if (/共享投资机遇|投洽会/.test(t)) return "cluster:cifit-xiamen";
    if (/天宮課堂|天宫课堂/.test(t)) return "cluster:tiangong-class";
    if (/黄金白银大跌|金价|黄金白银/.test(t)) return "cluster:gold-price";
    if (/租者置其屋/.test(t)) return "cluster:tps-scheme";
    if (/惠 康|^惠康$|優惠 券|优惠券/.test(t)) return "cluster:wellcome";
    if (/apm 打/.test(t)) return "cluster:apm-assault";
    if (/霍尔木兹/.test(t)) return "cluster:hormuz";
    if (/自梳女/.test(t)) return "cluster:zishu-nu";
    if (/周觅.*腾讯|腾讯合资/.test(t)) return "cluster:zhoumi-tencent";
    if (/巡检无人机|网联无人机/.test(t)) return "cluster:uav-spy";
    if (/黄仁勋|英伟达q2|英伟达称行业/i.test(t)) return "cluster:nvidia-huang";
    if (/中元節|中元节/.test(t)) return "cluster:hungry-ghost";
    if (/杀害在韩女生|杀中国女生|韩拟对杀中国女生|韩警方公开杀害中国女生|杀害中国女生嫌犯/.test(t)) return "cluster:korea-student";
    if (/老人.*索赔|扶老人|店内离世|店主已收到|祁东/.test(t)) return "cluster:qidong-shop";
    if (/许家印|許家印/.test(t)) return "cluster:hui-ka-yan";
    if (/鬥牛梗|狗咬死人|打鼓嶺|格鬥犬/.test(t)) return "cluster:ta-kwu-ling-dog";
    if (/英超|arsenal|兵工廠|epl|\bpl\b|科芬特里|coventry|曼联|曼聯|赫爾|赫尔|hull/i.test(t))
      return "cluster:epl-opener";
    if (/熱刺|热刺|tottenham|布蘭特福德|brentford/i.test(t)) return "cluster:tottenham";
    if (/長江存储|长江存储|长存控股|科创板史上最大ipo/i.test(t)) return "cluster:ymtc-ipo";
    if (/deepseek/i.test(t)) return "cluster:deepseek-v4";
    if (/召回|门把手|小米汽车召回|su7/i.test(t)) return "cluster:auto-recall";
    if (/中际旭创/.test(t)) return "cluster:zhongji-inchon";
    if (/微信折叠/.test(t)) return "cluster:wechat-fold";
    if (/微信.*转文字|按住转文字/.test(t)) return "cluster:wechat-stt";
    if (/人按机器人姿势|中国人形机器人的过去与现在/.test(t)) return "cluster:humanoid-games";
    if (/12\.4万亿|民生资金|育儿补贴/.test(t)) return "cluster:minsheng-124";
    if (/台湾海峡|美军机过航/.test(t)) return "cluster:taiwan-strait";
    if (/占座放零食|席位使用权|火车零食|零食占座|座位是给人坐的|买票占座|旅客买票占座/.test(t))
      return "cluster:train-seat";
    if (/镇水兽/.test(t)) return t;
    if (
      /雷暴|風暴|风暴|热带气旋|热带低压|熱帶|台风|颱風|简拉维|三台风|三个台风|三台共舞|沙德爾|沙德尔|sardel|low-pressure area/.test(
        t,
      )
    )
      return "cluster:hk-storm";
    if (/日本.*地震|东京地震|東京地震|北海道地震|mount fuji/i.test(t))
      return "cluster:japan-quake";
    if (/嫦娥七号/.test(t)) return "cluster:change7";
    if (/唐师曾/.test(t)) return "cluster:tang-shizeng";
    if (/金价|买一斤多黄金|水贝黄金/.test(t)) return "cluster:gold-price";
    if (/曼城|man city|bournemouth|伯恩茅斯|般尼茅夫|夏蘭特|haaland/i.test(t))
      return "cluster:man-city";
    if (/liverpool|利物浦|newcastle vs liverpool/i.test(t)) return "cluster:liverpool";
    if (/梁王|梁伟铿|王昶/.test(t)) return "cluster:liang-wang-worlds";
    if (/东风日产/.test(t)) return "cluster:dongfeng-nissan";
    if (/李嘉诚|李嘉誠/.test(t)) return "cluster:li-ka-shing";
    if (/去世亲人存款查询/.test(t)) return "cluster:deceased-deposits";
    if (/文和旅的融合|文旅融合/.test(t)) return "cluster:xi-culture-tourism";
    if (/伊朗.*石油|石油出口反制/.test(t)) return "cluster:iran-oil";
    if (/赵世勇|张忠当选中纪委/.test(t)) return "cluster:ccdi";
    if (/四六级成绩/.test(t)) return "cluster:cet-scores";
    if (/甲醛白菜|白菜蘸甲醛/.test(t)) return "cluster:formaldehyde-cabbage";
    if (/谁得罪谁/.test(t)) return "cluster:xi-anticorruption";
    if (/韩国.*狗肉|狗肉馆/.test(t)) return "cluster:korea-dog-meat";
    if (/皇马|real madrid|西甲|西班牙人|elche vs barcelona|\bla liga\b/i.test(t))
      return "cluster:la-liga";
    if (/拜仁|多特蒙德|德超杯/i.test(t)) return "cluster:bundesliga-supercup";
    if (/hpv疫苗/i.test(t)) return "cluster:hpv-school";
    if (/山洪/.test(t)) return "cluster:flash-flood";
    if (/邹幸彤|鄒幸彤|支聯會|李卓人/.test(t)) return "cluster:chow-hang-tung";
    if (
      /人形机器人|机器人运动会|机器人方阵|机器人方队|机器人百米|荣耀机器人|世界机器人大会|具身智能|宇树|羞答答的机器人|跑得很羞涩的机器人|天工机器人|天工团队|荣耀闪电|magic9|现实版钢铁侠|机器人只做人类|累瘫的机器人|倒地机器人|机器人“大厨”/.test(
        t,
      )
    )
      return "cluster:humanoid-games";
    if (/癌症疫苗|肿瘤疫苗|治疗性癌症疫苗|moderna|mrna癌症/i.test(t)) return "cluster:cancer-vaccine";
    if (/华为pura|pura x view|阔直板/i.test(t)) return "cluster:huawei-pura-x-view";
    if (/诺基亚/.test(t)) return "cluster:nokia-china";
    if (/大数据杀熟/.test(t)) return "cluster:price-discrimination";
    if (/樊振东/.test(t)) return "cluster:fan-zhendong";
    if (/阿里/.test(t)) return "cluster:alibaba-earnings";
    if (/肖戰|肖战/.test(t)) return "cluster:xiao-zhan";
    if (/气候异常|秋裤/.test(t)) return "cluster:china-climate";
    if (/宇树/.test(t)) return "cluster:unitree";
    if (/医院能办结婚证/.test(t)) return "cluster:hospital-marriage";
    if (/瑜伽垫/.test(t)) return "cluster:yoga-mat-hpv";
    if (/中国铁路/.test(t)) return "cluster:china-railway-ai";
    if (/智界rx|享界g9|余承东|鸿蒙智行|尚界合作模式/i.test(t)) return "cluster:huawei-auto";
    return t;
  }

  const byTitle = new Map();
  for (const r of rows) {
    const key = clusterKey(r.title);
    if (!byTitle.has(key)) byTitle.set(key, { title: r.title, hits: [] });
    byTitle.get(key).hits.push(r);
  }
  for (const cluster of byTitle.values()) {
    const gHit = cluster.hits.find((h) => h.platform === "google_trends");
    if (gHit) {
      cluster.title = gHit.title;
      continue;
    }
    cluster.hits.sort((a, b) => (b.volumeEstimate || 0) - (a.volumeEstimate || 0));
    cluster.title = cluster.hits[0].title;
  }

  const candidates = [];
  for (const [, { title, hits }] of byTitle) {
    const bestVol = Math.max(...hits.map((h) => h.volumeEstimate || 0));
    candidates.push({ title, hits, bestVol });
  }

  const maxVol = Math.max(1, ...candidates.map((c) => c.bestVol));

  const topicCandidates = candidates.map(({ title, hits, bestVol }) => {
    const volumeScore = Math.round(
      (100 * Math.log10(1 + bestVol)) / Math.log10(1 + maxVol),
    );
    let velocityScore = 0;
    for (const h of hits) {
      const gp = h.growthPercent || 0;
      const fromGrowth = gp ? Math.min(100, Math.round(gp / 10)) : 0;
      const fromRank = rankVelocity(h.rank);
      velocityScore = Math.max(velocityScore, fromGrowth, fromRank);
    }
    const cpScore = crossPlatformScore(hits);
    const families = new Set(hits.map((h) => h.platform));
    const compositeScore = Math.round(
      0.35 * volumeScore + 0.35 * velocityScore + 0.3 * cpScore,
    );
    const hasGbaGoogle = hits.some(
      (h) => h.platform === "google_trends" && GBA_GOOGLE_GEOS.has(h.geo),
    );
    const gbaRelevance =
      hasGbaGoogle || hits.some((h) => h.platform === "baidu" || h.platform === "weibo")
        ? "high"
        : "medium";

    return {
      id: slugify(title),
      displayTitle: title,
      gbaRelevance,
      platformHits: hits,
      volumeScore,
      velocityScore,
      crossPlatformScore: cpScore,
      compositeScore,
      platformCount: families.size,
    };
  });

  topicCandidates.sort((a, b) => b.compositeScore - a.compositeScore);

  const editorialTitles = new Set();
  for (const sec of data.sections || []) {
    const rows =
      sec.id === "google_trends"
        ? Object.values(sec.itemsByLocation || {}).flat()
        : [...(sec.items || []), ...Object.values(sec.itemsByBoard || {}).flat()];
    for (const it of rows) {
      if (!it?.title || it.title === "—") continue;
      if (it.isGossip === true || it.isNewsworthy === false) continue;
      if (sec.id === "google_trends" || it.isGbaRelevant === true) {
        editorialTitles.add(String(it.title).trim().toLowerCase());
      }
    }
  }
  const whyByTitle = new Map();
  for (const sec of data.sections || []) {
    const rows =
      sec.id === "google_trends"
        ? Object.values(sec.itemsByLocation || {}).flat()
        : [...(sec.items || []), ...Object.values(sec.itemsByBoard || {}).flat()];
    for (const it of rows) {
      const k = String(it.title || "").trim().toLowerCase();
      if (it.whyTrending && !whyByTitle.has(k)) whyByTitle.set(k, it.whyTrending);
      if (it.titleEn && !whyByTitle.has(k + "::en")) whyByTitle.set(k + "::en", it.titleEn);
      if (it.isGossip) whyByTitle.set(k + "::gossip", true);
    }
  }
  for (const c of topicCandidates) {
    const keys = [c.displayTitle, ...(c.platformHits || []).map((h) => h.title)].map((t) =>
      String(t || "").trim().toLowerCase(),
    );
    for (const k of keys) {
      if (!c.whyTrending && whyByTitle.get(k)) c.whyTrending = whyByTitle.get(k);
      if (!c.titleEn && whyByTitle.get(k + "::en")) c.titleEn = whyByTitle.get(k + "::en");
      if (whyByTitle.get(k + "::gossip") && k === String(c.displayTitle || "").trim().toLowerCase())
        c.isGossip = true;
    }
  }
  const head = [];
  const restEditorial = [];
  for (const c of topicCandidates) {
    const titles = [c.displayTitle, ...(c.platformHits || []).map((h) => h.title)].map((t) =>
      String(t).trim().toLowerCase(),
    );
    const editorial = titles.some((t) => editorialTitles.has(t));
    if (head.length < 20) head.push(c);
    else if (editorial) restEditorial.push(c);
  }
  const GBA_PLACE = /香港|澳门|广州|深圳|珠海|佛山|东莞|富士康|横琴|前海|南沙|jupas|百 佳|雷暴|許家印|许家印|沙田|至尊沙田|大衛施華|八達通|公仔|仰望|比亚迪|BYD/i;
  restEditorial.sort((a, b) => {
    const aLoc = GBA_PLACE.test(a.displayTitle + a.platformHits.map((h) => h.title).join()) ? 1 : 0;
    const bLoc = GBA_PLACE.test(b.displayTitle + b.platformHits.map((h) => h.title).join()) ? 1 : 0;
    if (aLoc !== bLoc) return bLoc - aLoc;
    return b.compositeScore - a.compositeScore;
  });
  const picked = [...head, ...restEditorial];
  const pickedTitles = new Set(
    picked.flatMap((c) => [c.displayTitle, ...(c.platformHits || []).map((h) => h.title)].map((t) =>
      String(t || "").trim().toLowerCase(),
    )),
  );
  const googleHkLeftovers = topicCandidates.filter((c) => {
    const titles = [c.displayTitle, ...(c.platformHits || []).map((h) => h.title)].map((t) =>
      String(t || "").trim().toLowerCase(),
    );
    if (titles.some((t) => pickedTitles.has(t))) return false;
    if (c.isGossip) return false;
    return (c.platformHits || []).some((h) => h.platform === "google_trends" && GBA_GOOGLE_GEOS.has(h.geo));
  });
  data.topicCandidates = [...picked, ...googleHkLeftovers].slice(0, 45);

  for (const secId of ["baidu", "weibo"]) {
    const sec = data.sections.find((s) => s.id === secId);
    if (!sec) continue;
    for (const it of sec.items || []) {
      const key = String(it.title || "").trim().toLowerCase();
      const prior = priorByTitle.get(key);
      const live = data.topicCandidates.find(
        (c) => String(c.displayTitle || "").trim().toLowerCase() === key,
      );
      const c = prior || live;
      if (!c) continue;
      if (c.gbaRelevance === "low") it.isGbaRelevant = false;
      else if (it.isGbaRelevant !== false && (c.gbaRelevance === "high" || c.gbaRelevance === "medium")) {
        it.isGbaRelevant = true;
      }
      if (c.whyTrending && !it.whyTrending) it.whyTrending = c.whyTrending;
      if (c.titleEn && !it.titleEn) it.titleEn = c.titleEn;
    }
  }

  return data;
}

function main() {
  if (!isFragment) {
    const data = JSON.parse(fs.readFileSync(fragPath, "utf8"));
    pruneData(data);
    fs.writeFileSync(fragPath, JSON.stringify(data, null, 2) + "\n");
    console.log("Pruned", fragPath);
    return;
  }
  const html = fs.readFileSync(fragPath, "utf8");
  const m = html.match(
    /(<script type="application\/json" id="trend-watch-data">\s*)([\s\S]*?)(\s*<\/script>)/,
  );
  if (!m) throw new Error("Missing trend-watch-data in fragment");
  const data = JSON.parse(m[2]);
  pruneData(data);
  const out =
    m[1] + JSON.stringify(data, null, 2) + m[3];
  fs.writeFileSync(fragPath, html.replace(m[0], out));
  console.log(
    "Pruned trendwatch.html — Google geos:",
    data.sections.find((s) => s.id === "google_trends")?.locations?.map((l) => l.id).join(", "),
  );
  console.log("Sections:", data.sections.map((s) => s.id).join(", "));
  console.log("topicCandidates:", data.topicCandidates.length);
}

main();
