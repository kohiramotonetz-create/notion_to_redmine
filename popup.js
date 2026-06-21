// popup.js

// config.js から読み込まれたグローバル変数を使用
const NOTION_API_KEY = CONFIG.NOTION_API_KEY;
const NOTION_DATABASE_ID = CONFIG.NOTION_DATABASE_ID;

document.getElementById('sync-btn').addEventListener('click', async () => {
  const statusDiv = document.getElementById('status');
  statusDiv.textContent = "Notionからタスクを抽出中...";

  try {
    const today = new Date().toISOString().split('T')[0];

    const response = await fetch(`https://api.notion.com/v1/databases/${NOTION_DATABASE_ID}/query`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${NOTION_API_KEY}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        filter: {
          and: [
            {
              property: "開始日",
              date: {
                equals: today
              }
            },
            {
              property: "Redmine連携ステータス",
              select: {
                equals: "未連携"
              }
            }
          ]
        }
      })
    });

    if (!response.ok) {
      throw new Error(`Notion API エラー: ${response.status}`);
    }

    const data = await response.json();
    const tasks = data.results;

    statusDiv.textContent = `対象タスクが ${tasks.length} 件見つかりました。\n`;
    console.log("抽出されたタスク一覧:", tasks);

    if (tasks.length === 0) {
      statusDiv.textContent += "同期するタスクはありません。";
      return;
    }

  } catch (error) {
    statusDiv.textContent = `エラーが発生しました: ${error.message}`;
    console.error(error);
  }
});