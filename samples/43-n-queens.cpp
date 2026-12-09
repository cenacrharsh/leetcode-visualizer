// input: n = 4
// input: n = 1
// expected: [[".Q..","...Q","Q...","..Q."],["..Q.","Q...","...Q",".Q.."]]
// expected: [["Q"]]
class Solution {
public:
    vector<vector<string>> solveNQueens(int n) {
        vector<vector<string>> result;
        vector<string> board(n, string(n, '.'));
        place(0, n, board, result);
        return result;
    }

    void place(int row, int n, vector<string>& board, vector<vector<string>>& result) {
        if (row == n) {
            result.push_back(board);
            return;
        }
        for (int col = 0; col < n; col++) {
            if (!safe(board, row, col, n)) continue;
            board[row][col] = 'Q';
            place(row + 1, n, board, result);
            board[row][col] = '.';
        }
    }

    bool safe(vector<string>& board, int row, int col, int n) {
        for (int r = 0; r < row; r++) {
            if (board[r][col] == 'Q') return false;
            int d = row - r;
            if (col - d >= 0 && board[r][col - d] == 'Q') return false;
            if (col + d < n && board[r][col + d] == 'Q') return false;
        }
        return true;
    }
};
