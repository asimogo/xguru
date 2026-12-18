/*
 * 文本匹配工具（纯函数）：
 * 1. foldText：NFKC 全半角归一、小写、繁体 → 简体折叠、空白合并；
 * 2. matchKeywords：中文关键词按「折叠后去空白的连续文本子串」匹配，英文关键词按词边界匹配；
 * 3. detectLanguage：简体 / 繁体 / 英文 / 中英混合 / 日文 / 韩文判断；
 * 4. hashText：FNV-1a 32 位文本指纹，用于缓存键与重复内容识别。
 * 关键词与正文使用同一折叠规则，所以简繁混写、全角字母都能互相命中。
 */
(function (root) {
  'use strict';

  /*
   * 繁体 → 简体常用字对照（每项两个字符：繁 简）。覆盖常用字与建筑、地产、经济、科技类词汇。
   * 只用于匹配时的折叠，不用于对外输出，因此一对多的字（如 乾/幹）只收录无歧义的方向。
   */
  const T2S_PAIRS = `
萬万 與与 醜丑 專专 業业 叢丛 東东 絲丝 兩两 嚴严 喪丧 個个 豐丰 臨临 為为 爲为 麗丽 舉举 義义 烏乌 樂乐 喬乔 習习 鄉乡 書书
買买 亂乱 爭争 於于 虧亏 雲云 亞亚 產产 畝亩 親亲 億亿 僅仅 從从 侖仑 倉仓 儀仪 們们 價价 眾众 衆众 優优 夥伙 會会 傘伞 偉伟 傳传
傷伤 倫伦 偽伪 體体 餘余 傭佣 俠侠 侶侣 偵侦 側侧 僑侨 係系 儔俦 儼俨 倆俩 儷俪 儉俭 債债 傾倾 僂偻 償偿 儲储 兒儿 兌兑 黨党
蘭兰 關关 興兴 茲兹 養养 獸兽 內内 岡冈 冊册 寫写 軍军 農农 馮冯 衝冲 決决 況况 凍冻 淨净 涼凉 減减 湊凑 幾几 鳳凤 憑凭 凱凯
擊击 鑿凿 劃划 劉刘 則则 剛刚 創创 刪删 別别 劑剂 劍剑 剝剥 劇剧 勸劝 辦办 務务 動动 勵励 勁劲 勞劳 勢势 勳勋 勻匀 區区 醫医
華华 協协 單单 賣卖 盧卢 鹵卤 臥卧 衛卫 卻却 廠厂 廳厅 曆历 歷历 厲厉 壓压 厭厌 廁厕 廂厢 廈厦 廚厨 廄厩 縣县 參参 雙双 發发
變变 敘叙 疊叠 葉叶 號号 嘆叹 籲吁 後后 嚇吓 呂吕 嗎吗 噸吨 聽听 啟启 啓启 吳吴 員员 嗆呛 嗚呜 詠咏 嚨咙 響响 啞哑 嘩哗 喲哟
嘮唠 喚唤 嘖啧 嗇啬 嘯啸 噴喷 嘍喽 噓嘘 囑嘱 團团 園园 圍围 國国 圖图 圓圆 聖圣 場场 壞坏 塊块 堅坚 壇坛 壩坝 墳坟 墜坠 壟垄
壘垒 墾垦 墊垫 塹堑 墮堕 壯壮 聲声 殼壳 壺壶 處处 備备 復复 複复 夠够 頭头 誇夸 夾夹 奪夺 奮奋 獎奖 奧奥 妝妆 婦妇 媽妈 嫵妩
婁娄 嬌娇 娛娱 嫻娴 嬰婴 嬸婶 孫孙 學学 孿孪 寧宁 寶宝 實实 寵宠 審审 憲宪 宮宫 寬宽 賓宾 寢寝 對对 尋寻 導导 壽寿 將将 爾尔
塵尘 堯尧 尷尴 屍尸 盡尽 層层 屆届 屬属 屢屡 嶼屿 歲岁 豈岂 嶇岖 崗岗 峴岘 嵐岚 島岛 嶺岭 峽峡 崢峥 巒峦 嶄崭 嶸嵘 巔巅 鞏巩
幣币 帥帅 師师 幃帏 帳帐 簾帘 幟帜 帶带 幀帧 幫帮 幗帼 莊庄 慶庆 廬庐 庫库 應应 廟庙 龐庞 廢废 廣广 開开 異异 棄弃 張张 彌弥
彎弯 彈弹 強强 歸归 當当 錄录 彥彦 徹彻 徑径 憶忆 憂忧 懷怀 態态 慫怂 悵怅 愴怆 憐怜 總总 懟怼 戀恋 懇恳 惡恶 惱恼 悅悦 懸悬
憫悯 驚惊 懼惧 慘惨 懲惩 憊惫 愜惬 慚惭 慣惯 憤愤 願愿 懾慑 懶懒 戲戏 戰战 戶户 紮扎 撲扑 託托 執执 擴扩 掃扫 揚扬 擾扰 撫抚
拋抛 摳抠 搶抢 護护 報报 擔担 擬拟 攏拢 揀拣 擁拥 攔拦 擰拧 撥拨 擇择 掛挂 摯挚 攣挛 撈捞 損损 撿捡 換换 搗捣 據据 擄掳 擲掷
攬揽 揮挥 攙搀 擱搁 摟搂 攪搅 攜携 攝摄 擺摆 搖摇 攤摊 撐撑 攆撵 擷撷 攢攒 敵敌 斂敛 數数 齋斋 鬥斗 斬斩 斷断 無无 舊旧 時时
曠旷 晝昼 顯显 晉晋 曬晒 曉晓 曄晔 暈晕 暉晖 暫暂 術术 樸朴 機机 殺杀 雜杂 權权 條条 來来 楊杨 傑杰 極极 構构 樞枢 棗枣 槍枪
楓枫 櫃柜 檸柠 柵栅 標标 棧栈 棟栋 欄栏 樹树 棲栖 樣样 橋桥 樺桦 檔档 樁桩 夢梦 檢检 橢椭 樓楼 欖榄 櫚榈 檻槛 檳槟 橫横 櫻樱
櫥橱 檁檩 歡欢 歐欧 殲歼 殘残 殞殒 殯殡 毆殴 毀毁 畢毕 斃毙 氈毡 氣气 氫氢 匯汇 彙汇 漢汉 湯汤 洶汹 溝沟 沒没 瀝沥 淪沦 滄沧
滬沪 濘泞 淚泪 瀘泸 瀉泻 潑泼 澤泽 潔洁 灑洒 窪洼 淺浅 漿浆 澆浇 濁浊 測测 濟济 瀏浏 渾浑 濃浓 濤涛 澇涝 漣涟 渦涡 渙涣 滌涤
潤润 澗涧 漲涨 澀涩 淵渊 漬渍 漸渐 漁渔 瀋沈 滲渗 溫温 遊游 灣湾 濕湿 潰溃 濺溅 濾滤 濫滥 濱滨 灘滩 瀟潇 濰潍 潛潜 瀾澜 瀕濒
滅灭 燈灯 靈灵 災灾 燦灿 爐炉 燉炖 點点 煉炼 熾炽 爍烁 爛烂 燭烛 煙烟 煩烦 燒烧 燴烩 燙烫 熱热 煥焕 愛爱 爺爷 牽牵 犧牺 狀状
猶犹 狽狈 獨独 狹狭 獅狮 獄狱 獲获 獵猎 豬猪 貓猫 獻献 瑪玛 環环 現现 璽玺 瓏珑 瑣琐 瓊琼 電电 畫画 暢畅 療疗 瘋疯 癢痒 瘓痪
癡痴 癮瘾 癱瘫 皺皱 盞盏 鹽盐 監监 蓋盖 盜盗 盤盘 睜睁 瞞瞒 矚瞩 矯矫 礦矿 碼码 磚砖 硯砚 礎础 碩硕 確确 礙碍 禮礼 禍祸 祿禄
禪禅 離离 禿秃 稈秆 種种 積积 稱称 穢秽 穩稳 窮穷 竊窃 竅窍 窯窑 竄窜 窩窝 窺窥 豎竖 競竞 篤笃 筆笔 箋笺 籠笼 築筑 篩筛 箏筝
籌筹 簽签 簡简 籃篮 籬篱 類类 糞粪 糧粮 緊紧 糾纠 紀纪 約约 紅红 紋纹 納纳 紐纽 純纯 紗纱 紙纸 級级 紛纷 紡纺 細细 組组 終终
紹绍 經经 綁绑 結结 繞绕 給给 絢绚 絡络 絕绝 絞绞 統统 絹绢 繡绣 綉绣 繼继 績绩 緒绪 續续 綺绮 綱纲 網网 綴缀 綸纶 維维 綿绵
綢绸 綜综 綻绽 綠绿 緞缎 締缔 編编 緣缘 緩缓 練练 緻致 縛缚 縫缝 縮缩 縱纵 繃绷 縷缕 織织 繕缮 繪绘 繩绳 繳缴 繹绎 纏缠 纖纤
纜缆 線线 綫线 罈坛 罰罚 罵骂 罷罢 羅罗 羈羁 翹翘 聳耸 恥耻 聶聂 聾聋 職职 聯联 聰聪 肅肃 腸肠 膚肤 腎肾 腫肿 脹胀 脅胁 膽胆
勝胜 朧胧 脛胫 膠胶 脈脉 臟脏 臍脐 腦脑 膿脓 腳脚 脫脱 臉脸 臘腊 醃腌 膩腻 騰腾 艦舰 艙舱 艱艰 豔艳 藝艺 節节 蕪芜 蘆芦 葦苇
蒼苍 蘋苹 莖茎 繭茧 薦荐 莢荚 蕎荞 薈荟 蕩荡 榮荣 葷荤 熒荧 蔭荫 藥药 萊莱 蓮莲 瑩莹 鶯莺 蘿萝 螢萤 營营 縈萦 蕭萧 薩萨 蔥葱
蔣蒋 藍蓝 薊蓟 驀蓦 薔蔷 藹蔼 蘊蕴 蘚藓 蘇苏 虜虏 慮虑 虛虚 蟲虫 雖虽 蝦虾 蝕蚀 蟻蚁 螞蚂 蠶蚕 蠻蛮 蛻蜕 蝸蜗 蠟蜡 蠅蝇 蟬蝉
釁衅 銜衔 補补 襯衬 襖袄 襪袜 襲袭 裝装 褲裤 見见 觀观 規规 覓觅 視视 覽览 覺觉 觸触 譽誉 計计 訂订 認认 譏讥 討讨 讓让 訓训
議议 訊讯 記记 講讲 諱讳 訝讶 許许 論论 訟讼 諷讽 設设 訪访 訣诀 證证 評评 識识 詐诈 訴诉 診诊 詞词 譯译 試试 詩诗 誠诚 話话
誕诞 詮诠 詭诡 詢询 該该 詳详 詫诧 誡诫 誣诬 語语 誤误 誘诱 說说 誦诵 請请 諸诸 諾诺 讀读 課课 誰谁 調调 諒谅 談谈 誼谊 謀谋
諜谍 謊谎 諧谐 謂谓 諮谘 諺谚 諦谛 謎谜 謝谢 謠谣 謙谦 謹谨 謬谬 譜谱 譴谴 誌志 穀谷 貝贝 貞贞 負负 貢贡 財财 責责 賢贤 敗败
賬账 貨货 質质 販贩 貪贪 貧贫 貶贬 購购 貯贮 貫贯 貳贰 賤贱 貼贴 貴贵 貸贷 貿贸 費费 賀贺 賊贼 賈贾 賄贿 賃赁 賂赂 資资 賦赋
賭赌 贖赎 賞赏 賜赐 賠赔 賴赖 贅赘 賺赚 賽赛 贊赞 贈赠 贏赢 趙赵 趕赶 趨趋 躍跃 跡迹 踐践 蹤踪 軀躯 車车 軌轨 軒轩 轉转 輪轮
軟软 轟轰 軸轴 輕轻 載载 轎轿 較较 輔辅 輛辆 輩辈 輝辉 輸输 轄辖 辭辞 辯辩 邊边 遼辽 達达 遷迁 過过 邁迈 運运 還还 這这 進进
遠远 違违 連连 遲迟 適适 選选 遜逊 遞递 邏逻 遺遗 遙遥 迴回 週周 鄧邓 郵邮 鄰邻 鬱郁 鄭郑 醞酝 醬酱 釀酿 釋释 裏里 裡里 鑒鉴
鑑鉴 針针 釘钉 釣钓 鈣钙 鈍钝 鈔钞 鐘钟 鍾钟 鈉钠 鋼钢 鑰钥 欽钦 鈞钧 鉤钩 鈕钮 錢钱 鉗钳 缽钵 鑽钻 鐵铁 鉑铂 鈴铃 鉛铅 銅铜
鋁铝 銀银 銘铭 鑄铸 鋤锄 鋪铺 舖铺 鋒锋 鋅锌 銷销 鏽锈 錶表 鋸锯 錯错 錨锚 錦锦 錘锤 錐锥 錠锭 鍵键 錫锡 鑼锣 鍋锅 鍛锻 鎖锁
鍍镀 鏈链 鏡镜 鏢镖 鐳镭 鑲镶 鎮镇 長长 門门 閃闪 閉闭 問问 闖闯 閏闰 閑闲 閒闲 間间 閔闵 悶闷 閘闸 鬧闹 閨闺 聞闻 閩闽 閥阀
閣阁 閱阅 闆板 闊阔 闌阑 闡阐 隊队 陽阳 陰阴 陣阵 階阶 際际 陸陆 隴陇 陳陈 陝陕 隕陨 險险 隨随 隱隐 隸隶 難难 雛雏 霧雾 靜静
韋韦 韌韧 韓韩 韻韵 頁页 頂顶 頃顷 項项 順顺 須须 頑顽 顧顾 頓顿 頒颁 頌颂 預预 顱颅 領领 頗颇 頸颈 頰颊 頻频 頹颓 穎颖 顆颗
題题 顏颜 額额 顛颠 顫颤 風风 颱台 臺台 檯台 颳刮 飄飘 飛飞 飢饥 飯饭 飲饮 飾饰 飽饱 飼饲 餌饵 饒饶 餃饺 餅饼 餓饿 館馆 饋馈
饅馒 馬马 馭驭 馱驮 馴驯 馳驰 驅驱 駁驳 驢驴 駛驶 駐驻 駝驼 駕驾 驛驿 驕骄 駱骆 駭骇 驗验 駿骏 騎骑 騙骗 騷骚 驟骤 髒脏 髮发
鬆松 鬍胡 鬚须 魚鱼 魯鲁 鮮鲜 鯨鲸 鱗鳞 鳥鸟 鳴鸣 鴨鸭 鴻鸿 鵝鹅 鶴鹤 鷹鹰 鹹咸 鹼碱 麥麦 麵面 麪面 黃黄 齊齐 齒齿 齡龄 龍龙
龔龚 龜龟 雞鸡 牆墙 採采 稅税 輿舆 準准 範范 麼么 製制 幹干 捨舍 繫系 隻只 祇只 佔占 佈布 併并 並并 嘗尝 嚐尝 徵征 傢家 牠它
妳你 峯峰 緬缅
`;

  const T2S = new Map();
  for (const pair of T2S_PAIRS.split(/\s+/)) {
    if (!pair) continue;
    const chars = Array.from(pair);
    if (chars.length !== 2 || chars[0] === chars[1]) continue;
    if (!T2S.has(chars[0])) T2S.set(chars[0], chars[1]);
  }
  /*
   * 语言检测时不计入的「两岸共用」字：它们是简化字，但在繁体文本中也常见（台、只、系、后、里、面…）
   * 或属于异体写法（内/內、决/決），计入会让繁体文本被误判为简体。
   */
  const SHARED_CHARS = new Set(Array.from('台只系干后里面松胡须谷志板并布占家它你制范准征舍采么回周游沈表冲余云丑于几划叶吁伙佣丰价个万党冈兑兹内册决凉删别卧却叙吕吴启线绣铺钟众'));
  const SIMPLIFIED_SET = new Set([...T2S.values()].filter((c) => !T2S.has(c) && !SHARED_CHARS.has(c)));
  const TRAD_DETECT = new Set([...T2S.keys()].filter((c) => !SHARED_CHARS.has(c)));

  const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  const HAN_G = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
  const KANA_G = /[\u3040-\u30ff]/g;
  const HANGUL_G = /[\uac00-\ud7af]/g;
  const LATIN_WORD_G = /[A-Za-z][A-Za-z'’-]*/g;

  function toSimplified(s) {
    let out = '';
    for (const ch of String(s || '')) out += T2S.get(ch) || ch;
    return out;
  }

  /** 统一折叠：NFKC（全角 → 半角）、小写、繁 → 简、空白合并 */
  function foldText(raw) {
    let s = String(raw || '');
    try { s = s.normalize('NFKC'); } catch (e) { /* 旧环境不支持时跳过 */ }
    s = toSimplified(s.toLowerCase());
    return s.replace(/\s+/g, ' ').trim();
  }

  function hasHan(s) {
    return HAN_RE.test(String(s || ''));
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** 预处理关键词：含中文时按去空白子串匹配，否则按英文词边界匹配 */
  function compileKeyword(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    const folded = foldText(text);
    if (!folded) return null;
    if (hasHan(folded)) {
      return { raw: text, folded, mode: 'cjk', needle: folded.replace(/\s+/g, '') };
    }
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(folded)}(?=$|[^a-z0-9])`);
    return { raw: text, folded, mode: 'word', re };
  }

  function compileKeywords(list) {
    const out = [];
    const seen = new Set();
    for (const kw of Array.isArray(list) ? list : []) {
      const c = compileKeyword(kw);
      if (!c || seen.has(c.folded)) continue;
      seen.add(c.folded);
      out.push(c);
    }
    return out;
  }

  /** 返回命中的关键词（原始写法，去重保序）；keywords 可以是字符串数组或 compileKeywords 的结果 */
  function matchKeywords(text, keywords) {
    const compiled = Array.isArray(keywords) && keywords.length && typeof keywords[0] === 'object'
      ? keywords
      : compileKeywords(keywords);
    if (!compiled.length) return [];
    const folded = foldText(text);
    if (!folded) return [];
    const compact = folded.replace(/\s+/g, '');
    const hits = [];
    for (const kw of compiled) {
      const ok = kw.mode === 'cjk' ? compact.includes(kw.needle) : kw.re.test(folded);
      if (ok) hits.push(kw.raw);
    }
    return hits;
  }

  /**
   * 判断文本语言：zh-Hant / zh-Hans / zh（简繁无法区分）/ en / mixed（中英混合）/ ja / ko / other / unknown。
   * hint 为 X 返回的 lang 字段（zh / en / ja / und…），只在本地统计无法判断时参考。
   */
  function detectLanguage(text, hint) {
    const s = String(text || '');
    const han = (s.match(HAN_G) || []).length;
    const kana = (s.match(KANA_G) || []).length;
    const hangul = (s.match(HANGUL_G) || []).length;
    const latinWords = (s.match(LATIN_WORD_G) || []).filter((w) => w.length >= 2 && !/^https?$/i.test(w)).length;
    let tradOnly = 0;
    let simpOnly = 0;
    for (const ch of s) {
      if (TRAD_DETECT.has(ch)) tradOnly++;
      else if (SIMPLIFIED_SET.has(ch)) simpOnly++;
    }
    const base = { han, latinWords, tradOnly, simpOnly };
    if (kana >= 3 && kana >= han * 0.2) return Object.assign({ lang: 'ja' }, base);
    if (hangul >= 3) return Object.assign({ lang: 'ko' }, base);
    if (han === 0 && latinWords === 0) {
      const h = String(hint || '').toLowerCase();
      return Object.assign({ lang: h && h !== 'und' && h !== 'zxx' ? h : 'unknown' }, base);
    }
    if (han === 0) return Object.assign({ lang: 'en' }, base);
    let zh = 'zh';
    if (tradOnly >= 2 && tradOnly > simpOnly * 1.5) zh = 'zh-Hant';
    else if (simpOnly >= 2 && simpOnly > tradOnly * 1.5) zh = 'zh-Hans';
    else if (tradOnly === 1 && simpOnly === 0) zh = 'zh-Hant';
    else if (simpOnly === 1 && tradOnly === 0) zh = 'zh-Hans';
    // 以「中文字数」与「英文词数」近似比较；英文词明显占比时视为中英混合
    if (latinWords >= 4 && latinWords * 2 >= han * 0.6) return Object.assign({ lang: 'mixed', zhVariant: zh }, base);
    return Object.assign({ lang: zh }, base);
  }

  /** 判断检测出的语言是否在可接受列表中（zh 可匹配 zh-Hans / zh-Hant；mixed 同时视为中文与英文） */
  function languageAccepted(detected, accepted) {
    const list = Array.isArray(accepted) ? accepted : [];
    if (!list.length) return true;
    const lang = String((detected && detected.lang) || detected || '');
    if (!lang || lang === 'unknown') return true;
    if (list.includes(lang)) return true;
    if (lang === 'zh') return list.some((l) => l.startsWith('zh'));
    if (lang === 'mixed') return list.includes('en') || list.some((l) => l.startsWith('zh'));
    return false;
  }

  /** FNV-1a 32 位指纹（十六进制 8 位），先做折叠，保证简繁、全半角写法得到同一指纹 */
  function hashText(text) {
    const s = foldText(text);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  const api = {
    T2S_SIZE: T2S.size,
    toSimplified,
    foldText,
    hasHan,
    compileKeyword,
    compileKeywords,
    matchKeywords,
    detectLanguage,
    languageAccepted,
    hashText,
    _pairsSource: T2S_PAIRS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { textMatch: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
