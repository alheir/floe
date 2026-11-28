`default_nettype none

// Floe demo. Keys from the 4x4 keypad go to the serial 7-segment display (the last four, in hex)
// and their labels to the UART terminal. The button (pin 2) clears the display.
// RGB LED: dim blue while scanning, green while a key is held, red while the button is held.
// In the logic analyzer, add the signal "state": the FSM shows its state names.
module top_demo (
    input  wire       btn,                    // pull-up: reads 0 while held
    input  wire [3:0] row,                    // keypad rows, pull-up
    output wire [3:0] col,                    // keypad columns, active low
    output wire       data, clk_ser, data_en, // serial display: 32 bits a..g,dp, left digit first
    output wire       tx,                     // UART 115200 8N1
    output wire       led_red, led_green, led_blue
);
    wire clk, b;
    wire [3:0] r;
    SB_HFOSC #(.CLKHF_DIV("0b10")) osc (.CLKHFPU(1'b1), .CLKHFEN(1'b1), .CLKHF(clk));   // 12 MHz
    SB_IO #(.PIN_TYPE(6'b0000_01), .PULLUP(1'b1)) io_btn (.PACKAGE_PIN(btn), .D_IN_0(b));
    SB_IO #(.PIN_TYPE(6'b0000_01), .PULLUP(1'b1)) io_row [3:0] (.PACKAGE_PIN(row), .D_IN_0(r));

    // Synchronizers for the asynchronous inputs.
    reg [3:0] r1 = 4'hf, r2 = 4'hf;
    reg [1:0] bs = 2'b11;
    always @(posedge clk) begin r1 <= r; r2 <= r1; bs <= {bs[0], b}; end
    wire hit = (r2 != 4'hf), clear = ~bs[1];

    // Keypad FSM: scan one column per ms; a key counts after 5 ms stable, and so does its release.
    localparam [1:0] SCAN = 2'd0, PRESS = 2'd1, HELD = 2'd2, RELEASE = 2'd3;
    localparam T_COL = 12_000, T_DEB = 60_000;
    reg [1:0]  state = SCAN, c = 2'd0, f = 2'd0;
    reg [16:0] t = 17'd0;
    reg        pressed = 1'b0;                // one cycle, when a key is confirmed
    always @(posedge clk) begin
        pressed <= 1'b0;
        t <= t + 1'b1;
        case (state)
            SCAN:    if (hit) begin state <= PRESS; t <= 0; end
                     else if (t == T_COL - 1) begin c <= c + 1'b1; t <= 0; end
            PRESS:   if (!hit) begin state <= SCAN; t <= 0; end
                     else if (t == T_DEB - 1) begin
                         state <= HELD; pressed <= 1'b1;
                         f <= !r2[0] ? 2'd0 : !r2[1] ? 2'd1 : !r2[2] ? 2'd2 : 2'd3;
                     end
            HELD:    if (!hit) begin state <= RELEASE; t <= 0; end
            RELEASE: if (hit) state <= HELD;
                     else if (t == T_DEB - 1) begin state <= SCAN; t <= 0; end
        endcase
    end
    assign col = ~(4'b0001 << c);

    // Key {row, column} -> hex value and ASCII label.
    reg [3:0] hex;
    reg [7:0] label;
    always @(*)
        case ({f, c})
            4'h0: {hex, label} = {4'h1, "1"};  4'h1: {hex, label} = {4'h2, "2"};
            4'h2: {hex, label} = {4'h3, "3"};  4'h3: {hex, label} = {4'hA, "A"};
            4'h4: {hex, label} = {4'h4, "4"};  4'h5: {hex, label} = {4'h5, "5"};
            4'h6: {hex, label} = {4'h6, "6"};  4'h7: {hex, label} = {4'hB, "B"};
            4'h8: {hex, label} = {4'h7, "7"};  4'h9: {hex, label} = {4'h8, "8"};
            4'hA: {hex, label} = {4'h9, "9"};  4'hB: {hex, label} = {4'hC, "C"};
            4'hC: {hex, label} = {4'hE, "*"};  4'hD: {hex, label} = {4'h0, "0"};
            4'hE: {hex, label} = {4'hF, "#"};  default: {hex, label} = {4'hD, "D"};
        endcase

    // Last four keys; vis marks the digits that have one.
    reg [15:0] digits = 16'h0;
    reg [3:0]  vis = 4'h0;
    always @(posedge clk)
        if (clear) vis <= 4'h0;
        else if (pressed) begin digits <= {digits[11:0], hex}; vis <= {vis[2:0], 1'b1}; end

    function [7:0] seg(input [3:0] h, input on);     // {dp, g..a}; blank if !on
        begin
            case (h)
                4'h0: seg = 8'h3f;  4'h1: seg = 8'h06;  4'h2: seg = 8'h5b;  4'h3: seg = 8'h4f;
                4'h4: seg = 8'h66;  4'h5: seg = 8'h6d;  4'h6: seg = 8'h7d;  4'h7: seg = 8'h07;
                4'h8: seg = 8'h7f;  4'h9: seg = 8'h6f;  4'hA: seg = 8'h77;  4'hB: seg = 8'h7c;
                4'hC: seg = 8'h39;  4'hD: seg = 8'h5e;  4'hE: seg = 8'h79;  default: seg = 8'h71;
            endcase
            if (!on) seg = 8'h00;
        end
    endfunction
    wire [31:0] frame = {seg(digits[3:0], vis[0]), seg(digits[7:4], vis[1]),
                         seg(digits[11:8], vis[2]), seg(digits[15:12], vis[3])};

    // Serial display: one bit every 64 cycles, data changes on the falling edge of clk_ser,
    // data_en high for the 32 bits (its falling edge latches). A new frame every 1 ms.
    reg [5:0]  dv = 6'd0;
    reg [7:0]  i = 8'd0;
    reg [31:0] fr = 32'h0;
    always @(posedge clk) begin
        dv <= dv + 1'b1;
        if (&dv) begin
            i <= (i == 8'd187) ? 8'd0 : i + 1'b1;
            if (i == 8'd187) fr <= frame;
        end
    end
    assign clk_ser = dv[5];
    assign data_en = (i < 8'd32);
    assign data    = data_en & fr[i[4:0]];

    // UART: the label of each key, 104 cycles per bit (12 MHz / 115200).
    reg [9:0] sh = 10'h3ff;
    reg [3:0] nb = 4'd0;
    reg [6:0] bc = 7'd0;
    always @(posedge clk)
        if (nb == 4'd0) begin
            if (pressed) begin sh <= {1'b1, label, 1'b0}; nb <= 4'd10; bc <= 7'd103; end
        end else if (bc == 7'd0) begin
            sh <= {1'b1, sh[9:1]}; nb <= nb - 1'b1; bc <= 7'd103;
        end else bc <= bc - 1'b1;
    assign tx = sh[0];

    // LED: the PWM on blue (1/8) shows that the LED averages its duty cycle.
    SB_RGBA_DRV #(.CURRENT_MODE("0b1"), .RGB0_CURRENT("0b000001"), .RGB1_CURRENT("0b000001"),
                  .RGB2_CURRENT("0b000001")) rgb (
        .CURREN(1'b1), .RGBLEDEN(1'b1),
        .RGB0PWM(state == HELD), .RGB1PWM(state == SCAN && dv[5:3] == 3'd0), .RGB2PWM(clear),
        .RGB0(led_green), .RGB1(led_blue), .RGB2(led_red));
endmodule
