// popup.js

const NOTION_API_KEY = CONFIG.NOTION_API_KEY;
const NOTION_DATABASE_ID = CONFIG.NOTION_DATABASE_ID;
const REDMINE_API_KEY = CONFIG.REDMINE_API_KEY;
const REDMINE_BASE_URL = CONFIG.REDMINE_BASE_URL;

document.getElementById('sync-btn').addEventListener('click', async () => {
  const statusDiv = document.getElementById('status');
  statusDiv.textContent = "Notionからタスクを抽出中...";

  try {
    const today = new Date().toISOString().split('T')[0];

    const notionResponse = await fetch(`https://api.notion.com/v1/databases/${NOTION_DATABASE_ID}/query`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${NOTION_API_KEY}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        filter: {
          and: [
            { property: "開始日", date: { equals: today } },
            { property: "Redmine連携ステータス", select: { equals: "未連携" } }
          ]
        }
      })
    });

    if (!notionResponse.ok) {
      throw new Error(`Notion API エラー: ${notionResponse.status}`);
    }

    const notionData = await notionResponse.json();
    const tasks = notionData.results;

    if (tasks.length === 0) {
      statusDiv.textContent = "本日開始の未連携タスクはありません。";
      return;
    }

    statusDiv.textContent = `${tasks.length} 件のタスクを順次 MyRedmine へ同期中...`;
    let successCount = 0;

    for (const task of tasks) {
      const props = task.properties;

      const title = props["題名"]?.title[0]?.plain_text || "無題のタスク";
      const startDate = props["開始日"]?.date?.start || null;
      const dueDate = props["期日"]?.date?.start || null;

      const trackerName = props["トラッカー"]?.select?.name;
      const priorityName = props["優先度"]?.select?.name;
      const assignedName = props["担当者"]?.select?.name || props["担当者"]?.people[0]?.name;
      const projectName = props["プロジェクト"]?.select?.name;
      const classroomName = props["教室"]?.select?.name; 

      const watcherNames = props["ウォッチャー"]?.multi_select?.map(item => item.name) || 
                           props["ウォッチャー"]?.people?.map(user => user.name) || [];
  // =================================================================
      // 【トグル内部追跡対応版】Notionのページ本文を取得する
      // =================================================================
      let description = "";
      try {
        // ブロックの子要素を再帰的に取得してマークダウン化する共通関数
        const getBlocksMarkdown = async (blockId, indent = "") => {
          const res = await fetch(`https://api.notion.com/v1/blocks/${blockId}/children?page_size=100`, {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${NOTION_API_KEY}`,
              'Notion-Version': '2022-06-28'
            }
          });

          if (!res.ok) return "";
          const data = await res.json();
          let markdownParts = [];

          for (const block of data.results) {
            const type = block.type;
            const textArray = block[type]?.rich_text;
            if (!textArray) continue;

            const plainText = textArray.map(t => t.plain_text).join("");
            let currentLine = "";

            // ブロックの種類に応じてマークダウン化
            switch (type) {
              case "heading_1": currentLine = `# ${plainText}`; break;
              case "heading_2": currentLine = `## ${plainText}`; break;
              case "heading_3": currentLine = `### ${plainText}`; break;
              case "bulleted_list_item": currentLine = `* ${plainText}`; break;
              case "numbered_list_item": currentLine = `1. ${plainText}`; break;
              case "quote": currentLine = `> ${plainText}`; break;
              case "to_do": 
                const checked = block[type].checked ? "[x]" : "[ ]";
                currentLine = `* ${checked} ${plainText}`; 
                break;
              case "toggle": currentLine = `* ${plainText}`; break; // トグルの親
              default: currentLine = plainText; break;
            }

            if (currentLine !== "") {
              markdownParts.push(indent + currentLine);
            }

            // 【超重要】トグルなど、子要素（中身）を持っている場合はさらに深く掘り下げる
            if (block.has_children) {
              // 子要素にはスペース4つのインデントを付与して読みやすくする
              const childrenMarkdown = await getBlocksMarkdown(block.id, indent + "    ");
              if (childrenMarkdown !== "") {
                markdownParts.push(childrenMarkdown);
              }
            }
          }

          return markdownParts.join("\n");
        };

        // ページのルート（最上階）からパースを開始
        description = await getBlocksMarkdown(task.id);

      } catch (blockError) {
        console.error("本文の取得・トグル解析に失敗しました:", blockError);
        description = "";
      }
      // =================================================================
　　　
      // config.js のマスターマップから各種IDへ完璧に変換
      const projectId = CONFIG.PROJECT_MAP[projectName] || null;
      const trackerId = CONFIG.TRACKER_MAP[trackerName] || 1; // デフォルト: ToDo(報告不要) [cite: 17]
      const priorityId = CONFIG.PRIORITY_MAP[priorityName] || 2; // デフォルト: 通常 [cite: 35]
      const assignedToId = CONFIG.USER_MAP[assignedName] || null;
      const classroomValueId = CONFIG.CLASSROOM_MAP[classroomName] || ""; // 教室の選択肢IDに変換 [cite: 41, 42]

      const watcherUserIds = watcherNames
        .map(name => CONFIG.USER_MAP[name])
        .filter(id => id !== undefined && id !== null);

      const redmineIssueData = {
        issue: {
          project_id: projectId,
          tracker_id: trackerId,
          priority_id: priorityId,
          subject: title,
          description: description,
          start_date: startDate,
          due_date: dueDate,
          assigned_to_id: assignedToId,
          watcher_user_ids: watcherUserIds,
          status_id: 1, // 初期ステータスは自動で「新規」に固定します [cite: 28]
          custom_fields: [
            {
              id: 1, // 教室カスタムフィールド
              value: classroomValueId.toString() // 選択肢の数値を文字列型で渡す
            }
          ]
        }
      };

      const redmineResponse = await fetch(`${REDMINE_BASE_URL}/issues.json`, {
        method: 'POST',
        headers: {
          'X-Redmine-API-Key': REDMINE_API_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(redmineIssueData)
      });

      if (redmineResponse.ok) {
        await fetch(`https://api.notion.com/v1/pages/${task.id}`, {
          method: 'PATCH',
          headers: {
            'Authorization': `Bearer ${NOTION_API_KEY}`,
            'Notion-Version': '2022-06-28',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            properties: {
              "Redmine連携ステータス": {
                select: { name: "連携済み" }
              }
            }
          })
        });

        successCount++;
      } else {
        console.error(`Redmine登録失敗: ${title}`, await redmineResponse.text());
      }
    }

    statusDiv.textContent = `同期完了しました！\n成功: ${successCount} 件 / 対象: ${tasks.length} 件`;

  } catch (error) {
    statusDiv.textContent = `エラーが発生しました: ${error.message}`;
    console.error(error);
  }
});