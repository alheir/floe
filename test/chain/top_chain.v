`default_nettype none

// Carrier board with two scan chains: 32 bits out through 595s and 32 bits in through 165s.
// The LEDs (out 31..16) show the switches (in 31..16); the display (out 15..4, active low) shows
// "123" and the keypad rows (in 10..7) in hex on the right digit, with every column active (out 3..0).
// Clock on pin 35, which the board's upduino.json marks as the oscillator.
module top_chain (
    input  wire clk,
    output reg  sout_din, sout_sclk, sout_rclk,
    output reg  sin_shld, sin_sclk,
    input  wire sin_dout
);
    initial {sout_din, sout_sclk, sout_rclk, sin_shld, sin_sclk} = 5'b00010;
    reg [1:0]  div = 0;
    reg [6:0]  step = 0;                // 0: load; 1..64: two halves per bit; 65: latch
    reg [31:0] so = 0, si = 0, in_word = 0;
    reg [13:0] mux = 0;
    wire [1:0] d = mux[13:12];          // 0 = right digit

    reg [6:0] seg;
    always @* case (d == 0 ? in_word[10:7] : 4'd3 - d + 4'd1)
        4'h1: seg = 7'h06; 4'h2: seg = 7'h5b; 4'h3: seg = 7'h4f; 4'h4: seg = 7'h66;
        4'h8: seg = 7'h7f; 4'h0: seg = 7'h3f; default: seg = 7'h40;
    endcase
    wire [31:0] out_word = {in_word[31:16], ~{1'b0, seg}, ~(4'b0001 << d), 4'b1111};

    always @(posedge clk) begin
        mux <= mux + 14'd1;
        div <= div + 2'd1;
        if (div == 2'd3) begin
            step <= step == 7'd65 ? 7'd0 : step + 7'd1;
            if (step == 7'd0) begin
                sout_rclk <= 0; sin_shld <= 0; so <= out_word;
            end else if (step == 7'd65) begin
                {sout_sclk, sin_sclk} <= 2'b00; sout_rclk <= 1; in_word <= si;
            end else if (step[0]) begin
                sin_shld <= 1; {sout_sclk, sin_sclk} <= 2'b00;
                sout_din <= so[31]; so <= {so[30:0], 1'b0};
            end else begin
                {sout_sclk, sin_sclk} <= 2'b11; si <= {si[30:0], sin_dout};
            end
        end
    end
endmodule
